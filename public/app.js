'use strict';

const byId = id => document.getElementById(id);
const localEdition=location.host==='127.0.0.1:8747';
const controls = Object.fromEntries([
  'address', 'go', 'takeover', 'end', 'welcome', 'welcome-title', 'frame', 'waiting-frame', 'manual-input',
  'manual-controls', 'demo-page', 'page-text', 'page-title', 'page-rows', 'access', 'open', 'model', 'prompt',
  'run', 'pause', 'cancel', 'history', 'empty', 'notice', 'session-state', 'connection', 'connection-message',
  'reconnect', 'jump-links', 'public-note', 'browser-guide', 'browser-guide-text'
].map(id => [id, byId(id)]));
const presets = Array.from(document.querySelectorAll('[data-prompt]'));
const browserNav = ['back', 'forward', 'reload'].map(action => [byId('browser-' + action), action]);
const storageKey = 'waypoint-session';
const newTabUrl = 'https://studio.waypoint.invalid/newtab';
function storedOrigins(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(saved) ? saved.filter(value => {
      try { const url = new URL(value); return url.protocol === 'https:' && url.origin === value; } catch { return false; }
    }).slice(0, 40) : [];
  } catch { return []; }
}
let bookmarks = storedOrigins('waypoint-bookmarks');
let recent = storedOrigins('waypoint-recent');
let lastVisited;
function persistSites(key, list) {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch {}
}
function drawSites(id, list) {
  const target = byId(id);
  const version = JSON.stringify(list);
  if (target.dataset.version === version) return;
  target.dataset.version = version;
  target.parentElement.hidden = !list.length;
  target.replaceChildren(...list.map(origin => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = new URL(origin).hostname;
    button.onclick = () => openAddress(origin);
    return button;
  }));
}
let saved = readSession();
let authenticated = false;
let id;
let state;
let frameUrl;
let busy = false;
let opening = false;
let pendingAddress;
const googleQueries = new Map();
let polling = false;
let refreshQueued = false;
let disconnected = false;
let retryAt = 0;
let retryDelay = 1200;
let revision = 0;

function readSession() {
  try {
    const entry = JSON.parse(sessionStorage.getItem(storageKey));
    if (entry && /^[a-f0-9]{48}$/.test(entry.id) && typeof entry.starting === 'boolean') return entry;
  } catch {}
  return null;
}

function remember(entry) {
  saved = entry;
  try {
    if (entry) sessionStorage.setItem(storageKey, JSON.stringify(entry));
    else sessionStorage.removeItem(storageKey);
  } catch {}
}

async function api(path, method = 'GET', body, launchId, signal, accessKey) {
  const deadline = AbortSignal.timeout(path==='/api/studio/starter' ? 175000 : path==='/api/studio/local' ? 95000 : path==='/api/studio/rewards' ? 16000 : ['/api/chat','/api/browser-plan'].includes(path) ? 55000 : launchId ? 40000 : 10000);
  const response = await fetch(path, {
    method,
    signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
    headers: {
      ...(accessKey && { authorization: 'Bearer ' + accessKey }),
      ...(saved && { 'x-waypoint-tab': saved.id }),
      ...(body && { 'content-type': 'application/json' }),
      ...(launchId && { 'x-waypoint-session-id': launchId })
    },
    body: body && JSON.stringify(body),
    cache: 'no-store'
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    throw Object.assign(new Error(failure.error || 'The browser service is unavailable.'), { status: response.status });
  }
  return path.endsWith('/frame') ? response.blob() : response.json();
}

const sessionUrl = (sessionId = id) => '/api/session/' + sessionId;
const expired = error => [404, 410].includes(error.status);
const transient = error => !error.status || error.status >= 500;

function inform(text) {
  controls.notice.hidden = !text;
  controls.notice.textContent = text;
}

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function paint() {
  const manual = state?.mode === 'manual';
  const running = state?.phase === 'running';
  const paused = state?.phase === 'paused';
  const unavailable = !id || busy || disconnected;
  const availableManually = manual && !unavailable;
  const tabs = state?.tabs || [];
  const locked = unavailable || running || paused;
  byId('browser-tabs').hidden = false;
  byId('new-tab').disabled = locked || tabs.length >= 3;
  byId('close-tab').disabled = locked || tabs.length < 2;
  const tabList = byId('tab-list');
  const tabVersion = JSON.stringify([locked,tabs]);
  if (tabList.dataset.version !== tabVersion) {
    tabList.dataset.version = tabVersion;
    tabList.replaceChildren(...tabs.map((tab, index) => {
      const button = document.createElement('button');
      button.textContent = (index + 1) + ' · ' + tab.label;
      button.setAttribute('aria-pressed', String(tab.active));
      button.disabled = locked || tab.active;
      button.onclick = () => send('switchTab', { tab: tab.id });
      return button;
    }));
  }
  if (!tabs.length && !tabList.childElementCount) { const tab=document.createElement('span'); tab.textContent='New tab'; tab.className='idle-tab'; tabList.append(tab); }
  const status = opening ? 'Opening session' : !id ? 'Offline' : state?.localHome ? 'Local workspace' : disconnected ? 'Reconnecting' :
    state?.publicMode ? 'Public browsing' : manual ? 'Manual control' : running ? 'Agent running' : paused ? 'Agent paused' :
      state?.phase === 'error' ? 'Run failed' : 'Agent ready';
  controls['session-state'].dataset.online = String(Boolean(id) && !disconnected);
  setText(controls['session-state'], status);
  controls.welcome.hidden = Boolean(id);
  setText(controls['welcome-title'], saved?.starting ? 'Finish opening your session' : saved ? 'Resume your session' : 'Open a private session');
  setText(controls.open, opening ? 'Connecting…' : saved?.starting ? 'Try again' : saved ? 'Resume session' : 'Open browser');
  controls.open.disabled = opening;
  controls.access.disabled = opening || authenticated;
  controls.access.hidden = authenticated;
  document.querySelector('label[for="access"]').hidden = authenticated;
  byId('access-help').hidden = authenticated;
  byId('welcome-description').textContent = authenticated
    ? 'Your key was accepted. You can retry without entering it again.'
    : localEdition?'Open Start Waypoint.cmd to sign in from this laptop.':'Connect to your cloud browser with your Waypoint access key.';
  if(localEdition && !authenticated){
    setText(controls['welcome-title'],'Open Waypoint on this laptop');
    setText(controls.open,opening?'Connecting…':'Choose owner.key');
    controls.access.hidden=true;
    controls.access.disabled=true;
    document.querySelector('label[for="access"]').hidden=true;
    byId('welcome-description').textContent='Double-click Start Waypoint.cmd for automatic sign-in. To use this tab, select owner.key from Waypoint-Local → private.';
  }
  const newTab = Boolean(id && state?.url === newTabUrl);
  byId('newtab-page').hidden = !!id && !newTab;
  controls.frame.hidden = !id || !frameUrl || newTab;
  const origin = state?.publicMode && state.url && !state.url.startsWith('https://studio.waypoint.invalid/') ? state.url : null;
  if (origin && origin !== lastVisited) {
    recent = [origin, ...recent.filter(value => value !== origin)].slice(0, 12);
    persistSites('waypoint-recent', recent);
  }
  lastVisited = origin;
  drawSites('bookmark-sites', bookmarks);
  drawSites('recent-sites', recent);
  byId('bookmark-site').disabled = !origin || locked;
  byId('bookmark-site').setAttribute('aria-pressed', String(bookmarks.includes(origin)));
  setText(byId('bookmark-site'), bookmarks.includes(origin) ? '★' : '☆');
  byId('browser-home').disabled = locked || newTab;
  controls['browser-guide'].hidden = !id || !!state?.localHome;
  const activeTab = tabs.find(tab => tab.active)?.id;
  for (const tab of googleQueries.keys()) {
    if (!tabs.some(item => item.id === tab)) googleQueries.delete(tab);
  }
  byId('retry-bing').hidden = origin !== 'https://www.google.com' || !googleQueries.has(activeTab);
  byId('retry-bing').disabled = busy || disconnected;
  const browserGuide = disconnected ? 'Showing the last frame while Waypoint reconnects.' :
    manual ? 'Click inside the page to interact with it directly.' :
      'Choose Take over to click and type, or use Browser tools for a sample task.';
  setText(controls['browser-guide-text'], browserGuide);
  controls.frame.tabIndex = availableManually ? 0 : -1;
  controls['waiting-frame'].hidden = !id || newTab || Boolean(frameUrl);
  controls['waiting-frame'].textContent = disconnected ? 'Waiting for the browser connection…' : 'Loading the browser view…';
  controls['jump-links'].hidden = !id;
  controls.end.hidden = !id;
  controls.end.disabled = unavailable;
  controls.connection.hidden = !disconnected;
  controls.reconnect.disabled = polling || busy;
  controls['manual-input'].hidden = !manual;
  controls['manual-controls'].disabled = !availableManually;
  controls.address.disabled = Boolean(id && locked);
  controls.go.disabled = Boolean(id && locked);
  for (const [button] of browserNav) button.disabled = !availableManually;
  if (document.activeElement !== controls.address) controls.address.value = newTab ? '' : (state?.url || '');
  if (state?.pageText && document.activeElement !== controls['demo-page']) {
    const path = new URL(state.url).pathname;
    controls['demo-page'].value = path;
  }
  controls.takeover.hidden = Boolean(state?.publicMode);
  controls.takeover.disabled = unavailable || Boolean(state?.publicMode);
  setText(controls.takeover, manual ? 'Return to agent' : 'Take over');
  controls['public-note'].hidden = !manual || !(state?.userPublicHosts || state?.publicHosts?.length);
  if (state?.publicMode) {
    setText(controls['public-note'], 'Public browsing uses manual control for this session. End it and open a fresh session to use the agent.');
  } else if (state?.userPublicHosts) {
    setText(controls['public-note'], 'Enter a public HTTPS address. Sites you enter stay in manual control.');
  } else if (state?.publicHosts?.length) {
    setText(controls['public-note'], 'Approved public sites: ' + state.publicHosts.join(', ') + '. Opening one switches this session to manual control.');
  }
  controls.run.disabled = unavailable || manual || running || controls.model.selectedOptions[0]?.dataset.available === 'false';
  controls.model.disabled = unavailable || manual || running;
  controls.prompt.disabled = !id || manual;
  controls.pause.disabled = unavailable || manual || (!running && !paused);
  setText(controls.pause, paused ? 'Resume' : 'Pause');
  controls.cancel.disabled = unavailable || manual || (!running && !paused);
  for (const preset of presets) preset.disabled = unavailable || manual || running;
  paintPage();
  paintHistory();
  document.dispatchEvent(new Event('waypoint-state'));
}

function paintPage() {
  const page = state?.pageText;
  controls['page-text'].hidden = !page;
  const version = state?.url || '';
  if (controls['page-text'].dataset.version === version) return;
  controls['page-text'].dataset.version = version;
  setText(controls['page-title'], page?.title || '');
  controls['page-rows'].replaceChildren(...(page?.rows || []).map(text => {
    const li = document.createElement('li');
    li.textContent = text;
    return li;
  }));
}

function paintHistory() {
  const history = state?.history || [];
  controls.empty.hidden = history.length > 0;
  const version = JSON.stringify(history);
  if (version === controls.history.dataset.version) return;
  controls.history.dataset.version = version;
  controls.history.replaceChildren(...history.slice().reverse().map(event => {
    const row = document.createElement('li');
    const label = document.createElement('strong');
    label.textContent = event.actor + ' · ' + new Date(event.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    row.dataset.actor = event.actor;
    row.append(label, document.createTextNode(event.text));
    return row;
  }));
}

function reset({ keepSession = false } = {}) {
  googleQueries.clear();
  revision++;
  id = undefined;
  authenticated = false;
  state = undefined;
  if (!keepSession) remember(null);
  disconnected = false;
  retryAt = 0;
  retryDelay = 1200;
  controls.frame.removeAttribute('src');
  if (frameUrl) URL.revokeObjectURL(frameUrl);
  frameUrl = undefined;
  paint();
}

function lostConnection(message = 'Connection interrupted. Waypoint will retry. The browser view may be out of date.') {
  if (!disconnected) setText(controls['connection-message'], message);
  disconnected = true;
  retryAt = Date.now() + retryDelay;
  retryDelay = Math.min(retryDelay * 2, 9600);
  paint();
}

async function refresh(force = false) {
  if(state?.localHome)return;
  if (polling && force) refreshQueued = true;
  if (polling || busy || !id || document.hidden || (!force && Date.now() < retryAt)) return;
  const expected = id;
  const version = revision;
  const current = () => id === expected && revision === version;
  const path = sessionUrl();
  polling = true;
  if (disconnected) paint();
  try {
    const [next, image] = await Promise.all([api(path), state?.url === newTabUrl ? null : api(path + '/frame')]);
    if (!current()) return;
    state = next;
    const old = frameUrl;
    if (image) {
      frameUrl = URL.createObjectURL(image);
      controls.frame.src = frameUrl;
      if (old) URL.revokeObjectURL(old);
    }
    const restored = disconnected;
    disconnected = false;
    retryAt = 0;
    retryDelay = 1200;
    if (restored) inform('Connection restored. Your browser session is ready.');
  } catch (error) {
    if (!current()) return;
    if (expired(error)) {
      reset({ keepSession: true });
      await connect();
    } else if (error.status === 401) {
      reset({ keepSession: error.status === 401 });
      inform(expired(error) ? 'This session has ended. Open a new browser session.' : error.message);
    } else if (error.status !== 429) {
      lostConnection();
    }
  } finally {
    polling = false;
    paint();
    if (refreshQueued) { refreshQueued=false; queueMicrotask(() => refresh(true)); }
  }
}

function actionFailure(error) {
  if (expired(error) || error.status === 401) reset({ keepSession: error.status === 401 });
  if (transient(error) && id) {
    lostConnection('Connection interrupted. Check action history when the session reconnects.');
  } else {
    inform(error.message);
  }
}

async function send(op, fields) {
  if (!id || busy || disconnected) return false;
  revision++;
  busy = true;
  paint();
  inform('');
  try {
    if(state?.localHome){
      try{ state=await api('/api/session','POST',undefined,id); }
      catch{ inform('The embedded browser could not start. Use the address bar for a normal browser tab. Chat and Clip studio are available.');return false; }
    }
    state = await api(sessionUrl() + '/control', 'POST', { op, ...fields });
    return true;
  } catch (error) {
    actionFailure(error);
    return false;
  } finally {
    busy = false;
    paint();
    refresh(true);
  }
}

byId('open-form').addEventListener('submit', async event => {
  event.preventDefault();
  if(localEdition && !authenticated){
    const picker=document.createElement('input');
    picker.type='file';
    picker.accept='.key';
    picker.onchange=async()=>{
      const file=picker.files[0];
      if(!file)return;
      let pass='';
      if(file.name==='owner.key' && file.size<=128)pass=await file.text().then(s=>s.trim()).catch(()=>'');
      if(!/^[a-f0-9]{64}$/.test(pass)){
        byId('welcome-description').textContent='Choose the owner.key file inside Waypoint-Local → private.';
        return;
      }
      await connect(pass);
    };
    picker.click();
    return;
  }
  await connect(controls.access.value.trim());
});

async function connect(accessKey) {
  if (opening || id) return;
  opening = true;
  controls.access.value = '';
  inform('Connecting to Waypoint…');
  paint();
  try {
    if (!saved) {
      const token = crypto.getRandomValues(new Uint8Array(24));
      const newId = Array.from(token, byte => byte.toString(16).padStart(2, '0')).join('');
      remember({ id: newId, starting: true });
    }
    if (accessKey) await api('/api/access', 'POST', undefined, undefined, undefined, accessKey);
    const models = await api('/api/models');
    authenticated = true;
    paint();
    if (location.hash === '#studio' && byId('studio').open) {
      inform('Clip studio connected. Choose Open browser to also start a remote tab.');
      return;
    }
    // A launch with the same id resumes the existing session or creates one after expiry.
    state = localEdition ? {localHome:true,url:newTabUrl,mode:'manual',tabs:[],history:[]} : await api('/api/session', 'POST', undefined, saved.id);
    id = saved.id;
    remember({ id, starting: false });
    controls.model.replaceChildren(...models.map(model => {
      const option = new Option(model.name + ' · ' + model.status, model.id);
      option.dataset.available = String(model.status !== 'Setup required');
      return option;
    }));
    document.dispatchEvent(new CustomEvent('waypoint-models', { detail: models }));
    inform('');
  } catch (error) {
    if (error.status === 401) authenticated = false;
    inform(error.status === 429 ? 'Your key was accepted. Close the other Waypoint browser session, then try again.' :
      transient(error) ? 'Waypoint could not connect. Try again.' : error.message);
  } finally {
    opening = false;
    paint();
    if (id) {
      controls['session-state'].focus({ preventScroll: true });
      if (pendingAddress) { const target=pendingAddress; pendingAddress=undefined; await openAddress(target); }
      refresh();
    } else {
      const target = authenticated || localEdition ? controls.open : controls.access;
      target.focus({ preventScroll: true });
      byId('welcome-description').textContent = controls.notice.textContent;
    }
  }
}

controls.end.addEventListener('click', async () => {
  if (!id || busy || disconnected) return;
  revision++;
  busy = true;
  paint();
  try {
    await api(state?.localHome?'/api/access':sessionUrl(), 'DELETE');
    reset();
    inform('Session ended.');
    controls.access.focus();
  } catch (error) {
    actionFailure(error);
  } finally {
    busy = false;
    paint();
  }
});

controls.reconnect.addEventListener('click', () => refresh(true));
controls.takeover.addEventListener('click', () => send(state?.mode === 'manual' ? 'release' : 'takeover'));
controls.pause.addEventListener('click', () => send(state?.phase === 'paused' ? 'resume' : 'pause'));
controls.cancel.addEventListener('click', () => send('cancel'));
controls.model.addEventListener('change', paint);
byId('new-tab').onclick = () => send('newTab');
byId('close-tab').onclick = () => send('closeTab');
byId('discover-form').onsubmit = async event => {
  event.preventDefault();
  const button = byId('discover-submit');
  const status = byId('discover-status');
  const results = byId('discover-results');
  results.replaceChildren();
  if (!id && !authenticated) { status.textContent = 'Connect to Waypoint first.'; return; }
  button.disabled = true;
  status.textContent = 'Checking YouTube…';
  try {
    const data = await api('/api/clip/discover', 'POST', {
      topic: byId('clip-topic').value, days: Number(byId('clip-days').value)
    });
    status.textContent = data.configured
      ? data.items.length ? 'Check reuse rights and attribution before choosing an original MP4.' : 'No matching Creative Commons videos found.'
      : 'Automatic discovery needs a YouTube API key. This manual search opens outside Waypoint without date or license filters.';
    const links = data.configured ? data.items : [{ title: 'Search YouTube on this device' }];
    for (const item of links) {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = item.video ? 'https://www.youtube.com/watch?v=' + encodeURIComponent(item.video)
        : 'https://www.youtube.com/results?search_query=' + encodeURIComponent(data.query);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = item.video ? item.title + ' · ' + item.channel : item.title;
      li.append(link);
      results.append(li);
    }
  } catch (error) { status.textContent = error.message; }
  finally { button.disabled = false; }
};
byId('clip-mode').onchange = () => {
  const auto = byId('clip-mode').value === 'highlight';
  byId('clip-start').disabled = byId('clip-start').hidden = byId('clip-start-label').hidden = auto;
  byId('clip-help').textContent = auto ? 'Find the most motion in the first 10 minutes and create a vertical MP4 for review.' : 'The start may move to a nearby keyframe.';
  byId('clip-export').textContent = auto ? 'Start clipping' : 'Export MP4';
};
byId('clip-form').addEventListener('submit', async event => {
  event.preventDefault();
  const source = byId('clip-video').files[0];
  const info = byId('clip-status');
  const download = byId('clip-download');
  if (!id) { info.textContent = 'Open a private browser session first.'; return; }
  if (!source || source.size > 32 * 1024 * 1024) { info.textContent = 'Choose an MP4 up to 32 MiB.'; return; }
  const button = byId('clip-export');
  if (button.disabled) return;
  const stop = byId('clip-stop');
  const preview = byId('clip-preview');
  const controller = new AbortController();
  stop.onclick = () => controller.abort();
  stop.hidden = false;
  preview.pause();
  preview.hidden = true;
  button.disabled = true;
  info.textContent = localEdition?'Exporting on your laptop…':'Exporting on the cloud host…';
  download.hidden = true;
  try {
    const reply = await fetch('/api/clip', { method: 'POST', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(150000)]),
      headers: { 'x-waypoint-tab': id, 'content-type': 'video/mp4', 'x-clip-mode': byId('clip-mode').value, 'x-clip-start': byId('clip-start').value,
        'x-clip-duration': byId('clip-duration').value }, body: source });
    if (!reply.ok) throw new Error((await reply.json()).error || 'Clip export failed.');
    if (download.href) URL.revokeObjectURL(download.href);
    download.href = URL.createObjectURL(await reply.blob());
    download.hidden = false;
    preview.src = download.href;
    preview.hidden = false;
    const start = reply.headers.get('x-clip-selected-start');
    info.textContent = start === null ? 'Your clip is ready.' : 'Vertical clip ready. Selected start at ' + start + ' seconds.';
  } catch (error) { info.textContent = controller.signal.aborted ? 'Export stopped.' : error.message; }
  finally { button.disabled = false; stop.hidden = true; }
});
for (const [button, action] of browserNav) button.addEventListener('click', () => send(action));
const searchEngines = {
  Google: 'https://www.google.com/search?q=',
  DuckDuckGo: 'https://html.duckduckgo.com/html/?q=',
  Bing: 'https://www.bing.com/search?q='
};
byId('search-help').textContent = localEdition?'Searches and links open in a new browser tab on this laptop.':'Searches and website addresses open in this Waypoint tab.';
async function openAddress(raw) {
  const input = raw.trim();
  if (!input) return;
  let destination = input;
  if (/^(?:chat\s*gpt|chatgt)$/i.test(input)) destination = 'https://chatgpt.com/';
  else if (!input.startsWith('/') && !/^https?:\/\//i.test(input)) {
    const isAddress = !/\s/.test(input) && !/^(site|filetype|inurl|intitle):/i.test(input) && input.includes('.');
    const engine = searchEngines[byId('search-engine').value] || searchEngines.Google;
    destination = isAddress ? 'https://' + input : engine + encodeURIComponent(input);
  }
  if(localEdition && !input.startsWith('/')){
    let site;
    try {site=new URL(destination)}catch{return inform('Check the web address.')}
    if(site.protocol!=='https:'||site.username||site.password)return inform('Use an HTTPS address.');
    window.open(site.href,'_blank','noopener,noreferrer');
    return;
  }
  if (!id) {
    pendingAddress = destination;
    if (opening) return;
    if (authenticated) return connect();
    inform('Enter your Waypoint key below to open this address in the cloud browser.');
    controls.access.focus();
    return;
  }
  if (busy || disconnected || ['running','paused'].includes(state?.phase)) return;
  if (state?.mode !== 'manual' && !await send('takeover')) return;
  const tab = state?.tabs?.find(item => item.active)?.id;
  googleQueries.delete(tab);
  if (tab && destination.startsWith(searchEngines.Google)) {
    googleQueries.set(tab, new URL(destination).searchParams.get('q'));
  }
  await send('navigate', { url: destination });
}
byId('retry-bing').onclick = () => {
  const query = googleQueries.get(state?.tabs?.find(item => item.active)?.id);
  if (query) openAddress(searchEngines.Bing + encodeURIComponent(query));
};
for (const [form, field] of [['address-form','address'],['newtab-form','newtab-query']]) {
  byId(form).addEventListener('submit', event => { event.preventDefault(); openAddress(byId(field).value); });
}
byId('browser-home').onclick = () => openAddress('/newtab');
byId('newtab-ai').onclick = () => byId('ai-mode').click();
byId('bookmark-site').onclick = () => {
  if (!lastVisited) return;
  bookmarks = bookmarks.includes(lastVisited) ? bookmarks.filter(site => site !== lastVisited) : [lastVisited, ...bookmarks].slice(0, 40);
  persistSites('waypoint-bookmarks', bookmarks);
  paint();
};
byId('clear-recent').onclick = () => { recent = []; persistSites('waypoint-recent', recent); paint(); };
byId('pages-form').addEventListener('submit', event => {
  event.preventDefault();
  send('navigate', { url: controls['demo-page'].value });
});
byId('prompt-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (controls.run.disabled) return;
  const prompt = controls.prompt.value;
  if (!prompt.trim()) return inform('Enter a command or choose a sample task.');
  const accepted = await send('run', { model: controls.model.value, prompt });
  if (accepted && controls.prompt.value === prompt) controls.prompt.value = '';
});
for (const button of presets) button.addEventListener('click', () => {
  controls.prompt.value = button.dataset.prompt;
  controls.prompt.focus();
});
for (const button of document.querySelectorAll('[data-key]')) {
  button.addEventListener('click', () => send('key', { key: button.dataset.key }));
}
for (const button of document.querySelectorAll('[data-scroll]')) {
  button.addEventListener('click', () => send('scroll', { dy: Number(button.dataset.scroll) }));
}

controls.frame.addEventListener('click', event => {
  if (state?.mode !== 'manual') return inform('Choose Take over to interact with the browser.');
  const bounds = controls.frame.getBoundingClientRect();
  const x = (event.clientX - bounds.left) / bounds.width * controls.frame.naturalWidth;
  const y = (event.clientY - bounds.top) / bounds.height * controls.frame.naturalHeight;
  send('click', { x, y });
});
let wheelBatch;
async function flushWheel(batch) {
  if (wheelBatch !== batch) return;
  if (disconnected || state?.mode !== 'manual' || id !== batch.session || state.tabs?.find(tab => tab.active)?.id !== batch.tab) {
    wheelBatch = undefined; return;
  }
  if (busy) { setTimeout(() => flushWheel(batch), 25); return; }
  wheelBatch = undefined;
  if (batch.dy) await send('scroll', { dy: Math.max(-960, Math.min(960, Math.round(batch.dy))) });
}
controls.frame.addEventListener('wheel', event => {
  if (state?.mode !== 'manual' || disconnected) return;
  event.preventDefault();
  if (!wheelBatch) {
    const batch = { dy: 0, session: id, tab: state.tabs?.find(tab => tab.active)?.id };
    wheelBatch = batch;
    setTimeout(() => flushWheel(batch), 24);
  }
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? controls.frame.clientHeight : 1;
  wheelBatch.dy += event.deltaY * unit;
}, { passive: false });
controls.frame.addEventListener('keydown', event => {
  if (state?.mode !== 'manual' || disconnected || !['Enter', 'Backspace', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  send('key', { key: event.key });
});
byId('input-form').addEventListener('submit', event => {
  event.preventDefault();
  const field = byId('manual-text');
  if (!field.value || busy || disconnected) return;
  send('type', { text: field.value });
  field.value = '';
});

if (location.protocol === 'file:') {
  byId('file-help').hidden = false;
  byId('app-content').hidden = true;
  byId('top-actions').hidden = true;
} else {
  setInterval(refresh, 1200);
  if (localEdition) {
    document.title='Waypoint · Private on this laptop';
    document.querySelector('.desktop-download')?.remove();
    byId('pair-phone').closest('details').hidden=true;
    byId('phone-handoff').parentElement.hidden=true;
    byId('chat-connections').querySelector('summary').textContent='Projects';
    byId('review-queue').previousElementSibling.textContent='Private to this laptop. Review clips here. Keep Waypoint running and Windows awake for scheduled tasks.';
    byId('watch-library').textContent='Start local automation';
    document.querySelector('#studio header a')?.remove();
    byId('access-help').textContent='Your local key is in Waypoint-Local / private / owner.key. Keep it private.';
    const pass=location.hash.match(/^#local=([a-f0-9]{64})$/)?.[1];
    const pairing=location.hash==='#pair';
    if(pass||pairing) history.replaceState(null,'','/');
    controls.end.textContent='Sign out';
    setTimeout(async()=>{
      if(pass)return connect(pass);
      if(!saved)remember({id:crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','').slice(0,16),starting:true});
      try{
        if((await api('/api/remembered')).remembered)return connect();
        if(!pairing)return;
        for(let n=0;n<120&&!id&&!opening;n++){
          const result=await api('/api/local-pair','POST');
          if(result.paired)return connect();
          byId('welcome-description').textContent='Waiting for approval on this laptop · '+result.code;
          await new Promise(resolve=>setTimeout(resolve,1500));
        }
        if(!id)paint();
      }catch{if(!id)paint();}
    },0);
  } else if (saved) connect();
  document.addEventListener('visibilitychange', () => refresh(true));
  window.addEventListener('online', () => refresh(true));
  window.addEventListener('offline', () => {
    if (id) {
      revision++;
      lostConnection('This device is offline. Waypoint will reconnect when the network returns.');
    }
  });
  paint();
}

try { byId('prompt-panel').hidden = sessionStorage.getItem('waypoint-tools-open') !== '1'; byId('tools-toggle').setAttribute('aria-expanded',String(!byId('prompt-panel').hidden)); } catch {} 
byId('tools-toggle').onclick=()=>{ const panel=byId('prompt-panel'); panel.hidden=!panel.hidden; byId('tools-toggle').setAttribute('aria-expanded',String(!panel.hidden)); try { sessionStorage.setItem('waypoint-tools-open',panel.hidden?'0':'1'); } catch {} if(!panel.hidden)panel.focus(); };



byId('close-tools').onclick=()=>{ byId('tools-toggle').click(); byId('tools-toggle').focus(); };
