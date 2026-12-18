import { createServer } from 'node:http';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { Chromium } from './chromium.mjs';
import { answer, browserPlan, ModelFailure, modelOptions, plan } from './models.mjs';
import { DEMO, assets as sampleAssets, demoPageText, interpret, rules, workflows } from './pilot.mjs';
import { parsePublicHosts } from './public-proxy.mjs';
import { mobileApprovals } from './mobile.mjs';
import { discoverClips, trimClip } from './clips.mjs';
import {admit} from './inbox.mjs';
import { createStudio } from './studio.mjs';

const assets = new Map([
  ['/Open-Clip-Studio.ps1', ['Open-Clip-Studio.ps1','application/octet-stream']],
  ['/studio.js', ['studio.js','text/javascript; charset=utf-8']],
  ['/rewards.js', ['rewards.js','text/javascript; charset=utf-8']],
  ['/studio.css', ['studio.css','text/css']],
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/phone', ['phone.html', 'text/html; charset=utf-8']],
  ['/waypoint-windows.zip', ['waypoint-windows.zip', 'application/zip']],
  ['/waypoint-companion.zip', ['waypoint-companion.zip', 'application/zip']],
  ['/phone.js', ['phone.js', 'text/javascript; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/qr.js', ['qr.js', 'text/javascript; charset=utf-8']],
  ['/conversation.js', ['conversation.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']]
]);
const TTL = 20 * 60_000;
const sessionIdPattern = /^[a-f0-9]{48}$/;

class ClientError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function sameSecret(value, secret) {
  const supplied = Buffer.from(value || '');
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function readBody(req, limit = 8192) {
  if ((req.headers['content-type'] || '').split(';')[0] !== 'application/json') throw new ClientError('Expected JSON.', 415);
  const pieces = [];
  let length = 0;
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    length += part.length;
    if (length > limit) {
      req.resume();
      throw new ClientError('Request is too large.', 413);
    }
    pieces.push(part);
  }
  try {
    const body = JSON.parse(Buffer.concat(pieces).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new ClientError('Invalid request.');
  }
}

function record(session, actor, text) {
  session.history.push({ at: new Date().toISOString(), actor, text });
  if (session.history.length > 36) session.history.shift();
}

function snapshot(session) {
  const { engine } = session;
  const url = engine.displayUrl();
  return {
    mode: session.mode, phase: session.phase, url, pageText: demoPageText(url), history: session.history, tabs: engine.tabs?.() || [],
    publicMode: engine.publicMode, publicHosts: Array.from(engine.publicHosts), userPublicHosts: Boolean(engine.userPublicHosts)
  };
}

async function run(session, task, modelId, planner) {
  const controller = new AbortController();
  session.controller = controller;
  session.phase = 'running';
  record(session, 'Agent', 'Started the ' + workflows[task].label + '.');
  try {
    const decision = await planner(modelId, task, controller.signal);
    if (controller.signal.aborted) return;
    if (decision.action !== task) throw new Error('The model returned an invalid action.');
    const workflow = workflows[decision.action];
    session.browserWork = (async () => {
      const source = DEMO + workflow.path;
      if (session.engine.url !== source) await session.engine.navigate(source);
      const rows = await session.engine.sourceRows();
      if (JSON.stringify(rows) !== JSON.stringify(task === 'eligibility' ? rules : sampleAssets)) {
        throw new Error('The demo source differed from the expected sample.');
      }
    })();
    await session.browserWork;
    if (controller.signal.aborted) return;
    record(session, 'Browser', 'Opened ' + workflow.button + '.');
    record(session, 'Result', workflow.result);
    if (decision.note) record(session, 'Model draft', decision.note);
    session.phase = 'ready';
  } catch (error) {
    if (controller.signal.aborted) return;
    session.phase = 'error';
    const detail = error instanceof ModelFailure ? error.message : 'The browser run failed.';
    record(session, 'System', detail + ' You can retry with the pilot fixture.');
  } finally {
    if (session.controller === controller) session.controller = null;
  }
}

function startRun(session, task, modelId, planner) {
  session.task = { task, modelId };
  void run(session, task, modelId, planner);
}

async function stopRun(session, phase) {
  session.controller?.abort();
  await session.browserWork?.catch(() => {});
  session.phase = phase;
}

function enforcePilotInput(body, max, field) {
  if (typeof body[field] !== 'string' || !body[field].trim() || body[field].length > max) throw new ClientError('Invalid ' + field + '.');
  return body[field];
}

async function control(session, body, options) {
  const op = body.op;
  if (['newTab','switchTab','closeTab'].includes(op)) {
    if (session.phase === 'running' || session.phase === 'paused') throw new ClientError('Finish the current browser task first.');
    try {
      if (op === 'newTab') await session.engine.newTab();
      else if (op === 'closeTab') await session.engine.closeTab();
      else await session.engine.activateTab(body.tab);
    } catch { throw new ClientError('Tab operation unavailable. Each session supports one to three tabs.'); }
    return;
  }
  if (op === 'pause' || op === 'cancel' || op === 'takeover') {
    if (op === 'pause' && session.phase !== 'running') throw new ClientError('Start a run before pausing.');
    await stopRun(session, op === 'pause' ? 'paused' : 'ready');
    if (op === 'takeover') session.mode = 'manual';
    if (op !== 'pause') session.task = null;
    record(session, 'You', { pause: 'Paused the run.', cancel: 'Cancelled the run.', takeover: 'Took control of the browser.' }[op]);
    return;
  }
  if (op === 'release') {
    if (session.engine.publicMode) throw new ClientError('Open a fresh session to use the agent.');
    if (session.engine.url?.endsWith('/signin')) {
      await session.engine.navigate(DEMO + '/');
      record(session, 'Browser', 'Returned to the campaign overview.');
    }
    session.mode = 'agent';
    record(session, 'You', 'Returned control to the agent.');
    return;
  }
  if (op === 'run' || op === 'resume') {
    if (session.mode !== 'agent' || session.phase === 'running') throw new ClientError('Return control to the agent or stop the current run.');
    if (op === 'resume') {
      if (session.phase !== 'paused' || !session.task) throw new ClientError('There is no paused run.');
      startRun(session, session.task.task, session.task.modelId, options.planner);
      return;
    }
    const prompt = enforcePilotInput(body, 2000, 'prompt');
    const selected = modelOptions().find(model => model.id === body.model);
    if (!selected || selected.status === 'Setup required') throw new ClientError('Configure this model endpoint before running.');
    let task;
    try { task = interpret(prompt); } catch (error) { throw new ClientError(error.message); }
    startRun(session, task, selected.id, options.planner);
    return;
  }

  if (session.mode !== 'manual') throw new ClientError('Use manual takeover before interacting with the page.');
  if (op === 'followLink') {
    const label = enforcePilotInput(body, 200, 'label');
    const origin = session.engine.displayUrl();
    const matches = await session.engine.page('Runtime.evaluate', {
      expression: 'Array.from(document.links).filter(a => a.getClientRects().length && a.innerText.trim().toLowerCase() === ' +
        JSON.stringify(label.toLowerCase()) + ').map(a => a.href).slice(0, 2)', returnByValue: true
    });
    const candidates = matches.result?.value;
    if (!Array.isArray(candidates) || candidates.length !== 1) throw new ClientError('A unique visible link with that label was not found.');
    const url = new URL(candidates[0]);
    if (url.origin !== new URL(origin).origin || url.username || url.password || url.protocol !== 'https:') throw new ClientError('Open cross-site links using the address bar.');
    if (session.engine.publicMode && session.engine.allowsPublicPage(url.href)) await session.engine.navigatePublic(url.href);
    else await session.engine.navigate(url.href);
    record(session, 'Browser', 'Opened the requested visible link.');
    return;
  }
  if (op === 'findText') {
    const phrase = enforcePilotInput(body, 200, 'phrase');
    const found = await session.engine.page('Runtime.evaluate', {
      expression: 'window.find(' + JSON.stringify(phrase) + ',false,false,true,false,false,false)',
      returnByValue: true
    });
    if (!found.result?.value) throw new ClientError('That text was not found on this page.');
    record(session, 'Browser', 'Found and selected the requested text.');
    return;
  }
  if (op === 'navigate') {
    const destination = enforcePilotInput(body, 1500, 'url');
    if (session.engine.allowsPublicPage(destination) || session.engine.allowTypedPublicPage?.(destination)) {
      if (!session.engine.publicMode) record(session, 'System', 'Switched this session to manual-only public browsing.');
      try { await session.engine.navigatePublic(destination); }
      catch { throw new ClientError('The approved public page did not load. Check the address and any required destination hosts.'); }
      record(session, 'You', 'Opened an approved public website.');
    } else {
      try { await session.engine.navigate(destination); }
      catch { throw new ClientError('Enter a demo address or an approved HTTPS website address.'); }
      record(session, 'You', 'Navigated to a demo page.');
    }
  } else if (op === 'back' || op === 'forward') {
    if (await session.engine.navigateHistory(op === 'back' ? -1 : 1)) {
      record(session, 'You', op === 'back' ? 'Went back in the browser.' : 'Went forward in the browser.');
    }
  } else if (op === 'reload') {
    await session.engine.page('Page.reload');
    record(session, 'You', 'Reloaded the browser page.');
  } else if (op === 'click') {
    await session.engine.click(body.x, body.y);
    record(session, 'You', 'Clicked in the browser.');
  } else if (op === 'scroll') {
    await session.engine.scroll(body.dy);
  } else if (op === 'key') {
    await session.engine.key(body.key);
  } else if (op === 'type') {
    if (typeof body.text !== 'string' || !body.text || body.text.length > 500) throw new ClientError('Invalid text.');
    await session.engine.page('Input.insertText', { text: body.text });
    record(session, 'You', 'Entered text in the browser.');
  } else {
    throw new ClientError('Unknown browser operation.');
  }
}

export function createApp({
  ownerToken, executable = process.env.CHROME_BIN, publicHosts = parsePublicHosts(process.env.WAYPOINT_PUBLIC_HOSTS),
  userPublicHosts = process.env.WAYPOINT_USER_PUBLIC_HOSTS === '1',
  launcher = () => Chromium.open(executable, process.env.CHROME_PROFILE_PARENT, { publicHosts, userPublicHosts }),
  planner = plan, chat = answer, limit = 2, localAccess
} = {}) {
  if (!ownerToken || ownerToken.length < 24) throw new Error('Set WAYPOINT_OWNER_TOKEN to a random secret of at least 24 characters.');
  const sessions = new Map();
  const studio = createStudio(process.env,undefined,undefined,localAccess?.rewards);
  const schedule = setInterval(() => studio.tick().catch(() => console.error('Studio worker stopped. Check storage.')), 15000).unref();
  const launches = new Map();
  const signAccess = (id, expiry) => createHmac('sha256', ownerToken)
    .update('waypoint-access-v1:' + id + ':' + expiry).digest('hex');
  const mobile = mobileApprovals();
  let phoneSession;
  const activePhoneSession = () => {
    const session = phoneSession && sessions.get(phoneSession.id);
    if (!session || phoneSession.expires <= Date.now() || session.mode !== 'manual' || session.engine.closed) {
      phoneSession = undefined;
      return null;
    }
    return session;
  };
  const chatChecks = new Map();
  let chatPending = false;
  let trimming = false;
  function dispose(id, session) {
    sessions.delete(id);
    session.controller?.abort();
    return session.engine.close();
  }

  function json(res, status, value) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
  }

  // Only forward the browser and phone routes. Never forward the owner cookie,
  // login key, provider secrets, Studio requests or an arbitrary destination.
  const browserKey=process.env.WAYPOINT_BROWSER_KEY;
  async function relay(req,res,owner,validTab,tab) {
    const headers={};
    if(owner) headers.authorization='Bearer '+browserKey;
    else if(/^Bearer [a-f0-9]{64}$/.test(req.headers.authorization||'')) headers.authorization=req.headers.authorization;
    if(validTab) headers['x-waypoint-tab']=tab;
    const launch=req.headers['x-waypoint-session-id'];
    if(launch && sessionIdPattern.test(launch)) headers['x-waypoint-session-id']=launch;
    let body;
    if(req.method==='POST' && req.url!=='/api/session') {
      headers['content-type']='application/json';
      body=JSON.stringify(await readBody(req));
    }
    const upstream=await fetch('http://waypoint-browser.railway.internal:8080'+req.url,{
      headers,method:req.method,body,redirect:'error',signal:AbortSignal.timeout(38000)
    });
    if(req.method==='DELETE' && req.url==='/api/session/'+tab && upstream.ok){
      res.setHeader('Set-Cookie','__Host-waypoint-'+tab+'=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict');
    }
    res.writeHead(upstream.status,{'content-type':upstream.headers.get('content-type')==='image/jpeg'?'image/jpeg':'application/json'});
    res.end(Buffer.from(await upstream.arrayBuffer()));
  }

  async function openSession(id) {
    try {
      const engine = await launcher();
      const session = { engine, mode: 'agent', phase: 'ready', history: [], touched: Date.now() };
      record(session, 'System', 'Opened a private pilot session.');
      sessions.set(id, session);
      return session;
    } finally {
      launches.delete(id);
    }
  }

  async function dispatch(req, res) {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('content-security-policy', "default-src 'self'; frame-ancestors 'none'; form-action 'none'; object-src 'none'; img-src 'self' blob:; media-src 'self' blob:");
    const path = req.url;
    if(localAccess && (req.headers.host!==localAccess.host ||
        (req.headers.origin && req.headers.origin!=='http://'+localAccess.host) ||
        (req.headers['sec-fetch-site']==='cross-site' && path.startsWith('/api/')))) {
      throw new ClientError('Use the private Waypoint address.',403);
    }
    if(localAccess && path==='/local-instance' && req.method==='GET' && !req.headers.origin) return res.end(localAccess.marker);
    const delivery = /^\/delivery\/([\w-]{43})$/.exec(path);
    if (delivery && ['GET','HEAD'].includes(req.method)) {
      const video = studio.delivery(delivery[1]);
      if (!video) throw new ClientError('Media expired.',404);
      res.writeHead(200, { 'content-type':'video/mp4', 'content-length':video.length });
      return res.end(req.method === 'GET' ? video : undefined);
    }
    const callback = /^\/oauth\/(youtube|instagram)\?/.exec(path);
    if (callback && req.method === 'GET') {
      const params = new URL(path,'https://waypoint.invalid').searchParams;
      try {
        await studio.callback(callback[1],params.get('state'),params.get('code'));
        res.writeHead(303, {location:'/connected'});
        return res.end();
      } catch { throw new ClientError('Connection failed or expired. Return to Waypoint and connect again.'); }
    }
    if (path === '/connected') return res.end('Sign-in finished. Return to Waypoint and verify the destination before enabling posting.');
    if (req.method === 'GET' && path === '/healthz') return json(res, 200, { status: 'ok', environment: 'controlled pilot' });
    if (req.method === 'GET' && assets.has(path)) {
      const [file, type] = assets.get(path);
      res.writeHead(200, { 'content-type': type });
      return res.end(await readFile(new URL('public/' + file, import.meta.url)));
    }
    const tab = req.headers['x-waypoint-tab'];
    const validTab = typeof tab === 'string' && sessionIdPattern.test(tab);
    const cookieName = localAccess ? '__Host-waypoint-desktop' : '__Host-waypoint-' + tab;
    const scope=localAccess?'desktop-v1':tab;
    const cookieFlags = '; Path=/; HttpOnly; Secure; SameSite=Strict';
    const bearer = sameSecret(req.headers.authorization, 'Bearer ' + ownerToken);
    const sameSite = !req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin';
    const issue=()=>{
      const seconds=localAccess?90*86400:28800;
      const expiry=Date.now()+seconds*1000;
      res.setHeader('Set-Cookie',cookieName+'='+expiry+'.'+signAccess(scope,expiry)+cookieFlags+'; Max-Age='+seconds);
    };
    if(localAccess&&path==='/api/local-pair'&&req.method==='POST'&&sameSite&&validTab){
      const code=createHash('sha256').update(tab).digest('hex').slice(0,24);
      if(!localAccess.approve(code))return json(res,200,{paired:false,code});
      issue();
      return json(res,200,{paired:true});
    }
    if (path === '/api/access' && req.method === 'POST') {
      if (!sameSite || !validTab || !(bearer || localAccess?.consume(req.headers.authorization))) throw new ClientError('Check your Waypoint access key.', 401);
      issue();
      return json(res, 200, { accepted: true });
    }
    const grant = validTab && req.headers.cookie?.split(/;\s*/).find(part => part.startsWith(cookieName + '='));
    const [expiry, signature] = grant ? grant.slice(cookieName.length + 1).split('.') : [];
    const owner = bearer || (!req.headers.authorization && Number(expiry) > Date.now() &&
      sameSecret(signature, signAccess(scope, expiry)));
    if(localAccess && path==='/api/remembered' && sameSite && validTab && req.method==='GET'){
      if(owner)issue();
      return json(res,200,{remembered:owner});
    }
    if (sameSite && owner && validTab && path === '/api/access' && req.method === 'DELETE') {
      res.setHeader('Set-Cookie', cookieName + '=; Max-Age=0' + cookieFlags);
      return json(res, 200, {closed:true});
    }
    if (!bearer && owner && ((path.startsWith('/api/session/') && path.split('/')[3] !== tab) ||
        (path === '/api/session' && req.headers['x-waypoint-session-id'] !== tab))) {
      throw new ClientError('Open this session in its original tab.', 403);
    }
    const mobileRoute = /^\/api\/mobile\/(invite|pair|revoke|request|state|phone|decide|handoff|finish|screen|input)$/.exec(path);
    if (mobileRoute && req.method === 'POST') {
      const action = mobileRoute[1];
      if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') throw new ClientError('Origin rejected.', 403);
      if (!['pair','phone','decide','screen','input','finish'].includes(action) && !owner) throw new ClientError('Open your private session.', 401);
      if(browserKey) return relay(req,res,owner,validTab,tab);
      const body = await readBody(req);
      if (['screen','input','finish'].includes(action)) {
        if (!(action === 'finish' && owner) && !mobile('phone', {}, req.headers.authorization)) throw new ClientError('Pair your phone first.', 403);
        if (action === 'finish') { phoneSession = undefined; return json(res, 200, { finished: true }); }
        const session = activePhoneSession();
        if (!session) throw new ClientError('Phone control ended.', 403);
        if (action === 'screen') {
          if (session.framePending) throw new ClientError('Frame pending.', 429);
          session.framePending = true;
          try {
            const image = await session.engine.frame();
            if (activePhoneSession() !== session || !mobile('phone', {}, req.headers.authorization)) throw new ClientError('Phone control ended.', 403);
            res.writeHead(200, { 'content-type': 'image/jpeg' });
            return res.end(image);
          } finally { session.framePending = false; }
        }
        if (!['click','key','type','scroll'].includes(body.op)) throw new ClientError('Unsupported phone action.');
        if (session.busy) throw new ClientError('Another action is finishing.', 409);
        session.busy = true;
        try {
          session.touched = Date.now();
          await control(session, body, { planner });
          return json(res, 200, { sent: true });
        } finally { session.busy = false; }
      }
      if (action === 'handoff') {
        const session = sessions.get(body.session);
        if (!session || session.mode !== 'manual' || session.busy || !mobile('state', {}).paired) throw new ClientError('Pair your phone and take manual control first.');
        phoneSession = { id: body.session, expires: Date.now() + 5 * 60000 };
        return json(res, 200, { handoff: true });
      }
      const result = mobile(action, body, req.headers.authorization);
      if (!result) throw new ClientError('Pairing or approval is unavailable or expired.', 403);
      if (action === 'pair' || action === 'revoke') phoneSession = undefined;
      return json(res, 200, { ...result, handoff: Boolean(activePhoneSession()) });
    }
    if (!sameSite || !owner) {
      throw new ClientError('Enter your Waypoint access key.', 401);
    }
    if(browserKey && /^\/api\/session(?:\/[a-f0-9]{48}(?:\/(?:frame|control))?)?$/.test(path) &&
      ['GET','POST','DELETE'].includes(req.method)) return relay(req,res,true,validTab,tab);
    if (req.method === 'GET' && path === '/api/models') return json(res, 200, modelOptions().map(option => {
      const check = chatChecks.get(option.id);
      return check && Date.now() - check.time < 900000 ? { ...option, recentChat: check.status } : option;
    }));
    if(localAccess && req.method==='POST' && path==='/api/studio/helper'){
      return json(res,200,localAccess.rewards.bridge(tab,await readBody(req)));
    }
    if(localAccess && req.method==='POST' && path==='/api/studio/local'){
      const input=await readBody(req);
      try{
        if(input.action==='login')await localAccess.rewards.login();
        else if(input.action==='instagram')await studio.callback('instagram',input.flow,{id:input.id,token:input.token});
        else throw Error();
        return json(res,200,{ok:true});
      }catch{throw new ClientError('Could not open Chrome or verify this account. Check access and try again.',400);}
    }
    if (req.method === 'GET' && path === '/api/studio') return json(res,200,studio.snapshot());
    if (req.method === 'POST' && path === '/api/studio/rewards') return json(res,200,await studio.reward(await readBody(req)));
    if (req.method === 'POST' && path === '/api/studio/starter') {
      if(trimming) throw new ClientError('Another export is active.',429);
      trimming=true;
      try {return json(res,200,await studio.starter((await readBody(req)).profile));}
      finally {trimming=false;}
    }
    const draft = /^\/api\/studio\/draft\/([a-f0-9-]{36})$/.exec(path);
    if (req.method === 'GET' && draft) {
      const clip = studio.video(draft[1]);
      if (!clip) throw new ClientError('Draft unavailable.',404);
      res.writeHead(200, { 'content-type':'video/mp4','content-length':clip.length });
      return res.end(clip);
    }
    if (req.method === 'POST' && path === '/api/studio') return json(res,200,studio.command(await readBody(req)));
    if (req.method === 'POST' && (path === '/api/studio/queue'||(localAccess && path==='/api/studio/inbox'))) {
      let meta;
      try { meta = JSON.parse(decodeURIComponent(req.headers['x-clip-meta'])); }
      catch { throw new ClientError('Invalid clip metadata.'); }
      if (!meta || typeof meta !== 'object' || req.headers['content-type'] !== 'video/mp4') throw new ClientError('Choose an MP4.');
      const parts = [];
      let size = 0;
      for await (const part of req.iterator({destroyOnReturn:false})) {
        size += part.length;
        if (size > 32*1024*1024) { req.resume(); throw new ClientError('Clip exceeds 32 MiB.',413); }
        parts.push(part);
      }
      if(path==='/api/studio/inbox'){
        try{await admit(process.env.WAYPOINT_INBOX,meta,Buffer.concat(parts),studio.snapshot().profiles[meta.profile]);}
        catch(e){throw new ClientError(e.library?e.message:'Check the campaign URL, destination and source. Duplicate files cannot be added.',400);}
        return json(res,201,{ok:true});
      }
      return json(res,201,studio.queue(meta.profile,meta,Buffer.concat(parts)));
    }
    if (req.method === 'POST' && path === '/api/groq') {
      const { token } = await readBody(req);
      if (typeof token !== 'string' || !/^gsk_[\w-]{12,240}$/.test(token)) throw new ClientError('Check the Groq API key.');
      const upstream = await fetch('https://api.groq.com/openai/v1/models', {
        headers:{authorization:'Bearer '+token}, redirect:'error', signal:AbortSignal.timeout(8000)
      });
      if (!upstream.ok) throw new ClientError('Groq rejected the key or is unavailable.',422);
      const ids = (await upstream.json()).data.map(item=>item.id);
      return json(res,200,ids.filter(value=>['openai/gpt-oss-20b','openai/gpt-oss-120b'].includes(value)));
    }
    if (req.method === 'POST' && path === '/api/clip/discover') {
      const { topic, days } = await readBody(req);
      return json(res, 200, await discoverClips(topic, days, process.env.YOUTUBE_API_KEY));
    }
    if (req.method === 'POST' && path === '/api/clip') {
      if (trimming) throw new ClientError('Another clip is being exported.', 429);
      trimming = true;
      try { return await trimClip(req, res); } finally { trimming = false; }
    }
    if (req.method === 'POST' && (path === '/api/chat' || path === '/api/browser-plan')) {
      const body = await readBody(req, 80000);
      const { model, messages } = body;
      if (typeof model !== 'string' || !Array.isArray(messages) || !messages.length || messages.length > 20 ||
        messages.at(-1)?.role !== 'user' || messages.some(message => !message ||
          !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string' ||
          !message.content.trim() || message.content.length > 4000)) {
        throw new ClientError('Send a message of up to 4,000 characters.');
      }
      if (chatPending) throw new ClientError('A reply is already in progress.', 429);
      chatPending = true;
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      try {
        const personal = typeof body.groqKey === 'string' && /^gsk_[\w-]{12,240}$/.test(body.groqKey) &&
          ['gpt-oss','gpt-oss-120b'].includes(model);
        const ask = personal ? (alias,history,signal,_env,_request,instruction) =>
          answer(alias,history,signal,{GROQ_API_KEY:body.groqKey},fetch,instruction) : chat;
        if (path === '/api/browser-plan') {
          if (messages.length !== 1) throw new ClientError('Send one browser task.');
          try {
            const steps = await browserPlan(model, messages[0].content, controller.signal, ask);
            return json(res, 200, { steps });
          } catch (error) { throw new ClientError(error instanceof ModelFailure ? error.message : 'Try opening a site, finding text, following a named link or scrolling.', 422); }
        }
        const history = messages.map(({ role, content }) => ({ role, content }));
        const reply = await ask(model, history, controller.signal);
        if (!personal) chatChecks.set(model, { time: Date.now(), status: 'Chat verified' });
        if (!res.destroyed) return json(res, 200, { reply });
      } catch (error) {
        if (path === '/api/chat' && error instanceof ModelFailure && !controller.signal.aborted &&
            modelOptions().some(option => option.id === model && option.status !== 'Setup required')) {
          chatChecks.set(model, { time: Date.now(), status: 'Last chat failed' });
        }
        if (!res.destroyed) throw error instanceof ModelFailure ? new ClientError(error.message, 422) : error;
      } finally {
        chatPending = false;
      }
      return;
    }
    if (req.method === 'POST' && path === '/api/session') {
      const requested = req.headers['x-waypoint-session-id'];
      if (requested !== undefined && !sessionIdPattern.test(requested)) throw new ClientError('Invalid session ID.');
      const id = requested || randomBytes(24).toString('hex');
      if (sessions.has(id)) return json(res, 200, { id, ...snapshot(sessions.get(id)) });
      if (launches.has(id)) return json(res, 200, { id, ...snapshot(await launches.get(id)) });
      if (sessions.size + launches.size >= limit) {
        throw new ClientError('All browser slots are in use. Close an active session or wait for expiry.', 429);
      }
      const launch = Promise.resolve().then(() => openSession(id));
      launches.set(id, launch);
      return json(res, 201, { id, ...snapshot(await launch) });
    }

    const match = /^\/api\/session\/([a-f0-9]{48})(?:\/(frame|control))?$/.exec(path);
    const session = match && sessions.get(match[1]);
    if (!session) throw new ClientError('Session expired or was closed.', 404);
    if (session.engine.closed) {
      await dispose(match[1], session);
      throw new ClientError('Browser disconnected. Open a new session.', 410);
    }
    if (req.method === 'GET' && match[2] === 'frame') {
      if (session.framePending) throw new ClientError('A frame is already being captured.', 429);
      session.framePending = true;
      try {
        const image = await session.engine.frame();
        res.writeHead(200, { 'content-type': 'image/jpeg' });
        return res.end(image);
      } finally {
        session.framePending = false;
      }
    }
    if (req.method === 'GET' && !match[2]) return json(res, 200, snapshot(session));
    if (req.method === 'DELETE' && !match[2]) {
      if (tab === match[1]) res.setHeader('Set-Cookie', cookieName + '=; Max-Age=0' + cookieFlags);
      await dispose(match[1], session);
      return json(res, 200, { closed: true });
    }
    if (req.method === 'POST' && match[2] === 'control') {
      if (session.busy) throw new ClientError('Previous browser operation is still finishing.', 409);
      session.busy = true;
      try {
        const body = await readBody(req);
        if (!sessions.has(match[1])) throw new ClientError('Session was closed.', 404);
        if (phoneSession?.id === match[1]) phoneSession = undefined;
        session.touched = Date.now();
        await control(session, body, { planner });
        return json(res, 200, snapshot(session));
      } finally {
        session.busy = false;
      }
    }
    throw new ClientError('Unknown route.', 404);
  }

  const server = createServer({ requestTimeout: 20000, headersTimeout: 10000 }, (req, res) => {
    dispatch(req, res).catch(error => {
      if (res.headersSent) return res.destroy();
      json(res, error.status || 503, { error: error.status ? error.message : 'Browser service unavailable. Check the host configuration and retry.' });
    });
  });
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [id, session] of sessions) {
      if (now - session.touched > TTL) dispose(id, session).catch(() => {});
    }
  }, 30_000).unref();
  server.on('close', () => {
    clearInterval(schedule);
    localAccess?.rewards.close();
    studio.close();
    clearInterval(sweep);
    for (const [id, session] of sessions) dispose(id, session).catch(() => {});
  });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const executable = process.env.CHROME_BIN;
  if (!executable) throw new Error('Set CHROME_BIN to the installed Chromium executable.');
  const limit = Number(process.env.WAYPOINT_SESSION_LIMIT || 2);
  if (!Number.isInteger(limit) || limit < 1 || limit > 2) throw new Error('WAYPOINT_SESSION_LIMIT must be 1 or 2.');
  const app = createApp({ ownerToken: process.env.WAYPOINT_OWNER_TOKEN, executable, limit });
  if (process.env.WAYPOINT_VERIFY_SANDBOX === '1' && !process.env.WAYPOINT_BROWSER_KEY) {
    try {
      const browser = await Chromium.open(executable, process.env.CHROME_PROFILE_PARENT);
      await browser.close();
    } catch {
      console.error('Chromium startup check unavailable. Each browser request must still launch sandboxed Chromium.');
    }
  }
  const port = Number(process.env.PORT || 8080);
  const host = process.env.BIND_ADDRESS || '127.0.0.1';
  app.listen(port, host, () => console.log('Waypoint listening on http://' + host + ':' + port));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => app.close());
}

