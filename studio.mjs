import { DatabaseSync } from 'node:sqlite';
import { createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { platforms, socialProviders } from './social.mjs';
import { createLibrary } from './library.mjs';
import {clipUrl,campaignUrl,readPublicCampaign,recordState,platforms as rewardPlatforms} from './rewards.mjs';

const profiles = ['sports','motivation','gaming'];
const topics = { sports: ['football','basketball','american','tennis'], motivation: ['motivation'], gaming: ['gaming'] };
function requireValue(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { status: 400 });
}
const code = () => randomBytes(32).toString('base64url');
const publicAccount = account => account && ({ id:account.id, name:account.name, enabled:account.enabled });

export function createStudio(env, providers = socialProviders(env), library = createLibrary(env), browser) {
  const folder = env.WAYPOINT_STUDIO_DIR;
  const durable = Boolean(folder && env.WAYPOINT_STUDIO_KEY?.length >= 32);
  if (durable) mkdirSync(folder, { recursive:true, mode:0o700 });
  const key = createHash('sha256').update(durable ? env.WAYPOINT_STUDIO_KEY : code()).digest();
  const db = new DatabaseSync(durable ? join(folder, 'studio.sqlite') : ':memory:');
  db.exec(`CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, data TEXT);
    CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, video BLOB);`);
  const saved = db.prepare('SELECT data FROM state WHERE id = 1').get();
  const state = saved ? JSON.parse(saved.data) : {
    profiles: Object.fromEntries(profiles.map(id => [id, {running:false, interval:480, next:0, accounts:{}}])),
    jobs: []
  };
  const save = () => db.prepare('INSERT OR REPLACE INTO state VALUES (1,?)').run(JSON.stringify(state));
  const flows = new Map();
  const mediaLinks = new Map();
  let active;
  for (const job of state.jobs) {
    for(const entry of state.rewards||[])if(entry.status==='submitting'){
      entry.status='published';entry.attention='Interrupted. Check the dashboard before submitting again.';
    }
    if (job.status === 'sending') {
      job.status = 'review';
      state.profiles[job.profile].running = false;
      delete state.profiles[job.profile].automation;
    }
  }
  save();
  function seal(token) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64');
  }
  function unseal(value) {
    const raw = Buffer.from(value,'base64');
    const cipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0,12));
    cipher.setAuthTag(raw.subarray(12,28));
    return Buffer.concat([cipher.update(raw.subarray(28)),cipher.final()]).toString('utf8');
  }
  function snapshot() {
    return {
      durable, libraryReady:library.ready(), captionsReady:!!env.GROQ_API_KEY, rewards:state.rewards||[],
      ready: Object.fromEntries(platforms.map(p => [p, durable && providers.available(p)])),
      profiles: Object.fromEntries(profiles.map(id => {
        const p = state.profiles[id];
        return [id, {...p, accounts: Object.fromEntries(platforms.map(k => [k, publicAccount(p.accounts[k])]))}];
      })),
      jobs:state.jobs.filter((job,i)=>job.status!=='published'||i>=state.jobs.length-100).reverse()
    };
  }
  function hold(profile) {
    delete state.profiles[profile].automation;
    state.profiles[profile].running = false;
    if (active?.profile === profile) active.controller.abort();
    for (const job of state.jobs) {
      if (job.profile === profile && job.status === 'queued') job.status = 'held';
    }
  }
  function removeMedia(id) {
    db.prepare('DELETE FROM media WHERE id=?').run(id);
  }
  function queue(profile, meta, video, needsReview=false) {
    requireValue(profiles.includes(profile) && topics[profile].includes(meta.topic), 'Check the profile and category.');
    requireValue(meta.rights === true && typeof meta.kids === 'boolean', 'Confirm usage rights and audience.');
    requireValue(typeof meta.title === 'string' && meta.title.trim() && meta.title.length <= 95 &&
      !/[<>]/.test(meta.title) && typeof meta.description === 'string' && meta.description.length <= 1900,
      'Check the title and attribution.');
    requireValue(!/\b(cricket|ipl|wicket|batsman|t20)\b/i.test(meta.title + ' ' + meta.description), 'Cricket is excluded.');
    requireValue(video.length <= 32*1024*1024 && video.toString('ascii',4,8) === 'ftyp', 'Choose an exported MP4 up to 32 MiB.');
    const hash = createHash('sha256').update(video).digest('hex');
    requireValue(!state.jobs.some(j => j.hash === hash || (meta.source && j.source === meta.source)), 'This source or video is already in the queue or history.');
    requireValue(!meta.source || /^[a-f0-9]{64}$/.test(meta.source), 'Invalid source fingerprint.');
    const size = db.prepare('SELECT coalesce(sum(length(video)),0) AS total FROM media').get().total;
    requireValue(size + video.length <= (durable ? 360 : 48)*1024*1024, 'Remove an old draft to free queue space.');
    const job = { id: randomUUID(), profile, hash, source:meta.source, topic:meta.topic, title:meta.title.trim(),
      description:meta.description, kids:meta.kids, needsReview, status:'held', targets:{}, sent:{}, created:Date.now() };
    db.exec('BEGIN');
    try {
      db.prepare('INSERT INTO media VALUES (?,?)').run(job.id,video);
      state.jobs.push(job);
      save();
      db.exec('COMMIT');
    } catch (error) {
      if (state.jobs.at(-1) === job) state.jobs.pop();
      db.exec('ROLLBACK');
      throw error;
    }
    return snapshot();
  }
  async function callback(platform, token, authCode) {
    const flow = flows.get(token);
    requireValue(flow && flow.platform === platform && flow.expires > Date.now() && !flow.used && authCode, 'Connection expired.');
    flow.used = true;
    const account = await providers.connect(platform,authCode,flow.verifier);
    requireValue(account.id && account.name && account.token, 'Account verification failed.');
    flow.account = {...account, token:seal(account.token), enabled:false};
  }
  function command(input) {
    const {profile, action, platform, jobId} = input;
    requireValue(profiles.includes(profile), 'Choose a profile.');
    const p = state.profiles[profile];
    const job = state.jobs.find(j => j.id === jobId && j.profile === profile);
    if (['connect','disconnect','enable','confirm'].includes(action)) {
      requireValue(platforms.includes(platform), 'Choose a platform.');
      if (action === 'connect') {
        requireValue(durable && providers.available(platform), 'Configure persistent storage and provider OAuth first.');
        for (const [k,v] of flows) if (v.expires <= Date.now() || (v.profile===profile && v.platform===platform)) flows.delete(k);
        const token = code();
        const {url,verifier} = providers.begin(platform,token);
        flows.set(token,{profile,platform,verifier,expires:Date.now()+600000});
        return {url,token};
      }
      if (action === 'confirm') {
        const flow = flows.get(input.token);
        requireValue(flow?.profile === profile && flow.platform === platform && flow.expires > Date.now() && flow.account, 'Finish sign-in in Chrome first.');
        if (!input.accountId) return {candidate:publicAccount(flow.account)};
        requireValue(input.accountId === flow.account.id, 'Check the account again.');
        hold(profile);
        p.accounts[platform] = flow.account;
        flows.delete(input.token);
      } else if (action === 'disconnect') {
        hold(profile);
        delete p.accounts[platform];
        for (const [k,v] of flows) if (v.profile===profile && v.platform===platform) flows.delete(k);
      } else {
        requireValue(p.accounts[platform] && typeof input.enabled === 'boolean', 'Connect this account first.');
        hold(profile);
        p.accounts[platform].enabled = input.enabled;
      }
    } else if (action === 'assign') {
      requireValue(job?.status === 'held', 'Choose a held draft.');
      const targets = {};
      for (const k of platforms) {
        if (p.accounts[k]?.enabled && !job.sent[k]) targets[k] = p.accounts[k].id;
      }
      requireValue(Object.keys(targets).length && JSON.stringify(input.targets) === JSON.stringify(targets), 'Check enabled destinations.');
      if (job.needsReview) {
        requireValue(input.rights===true && typeof input.kids==='boolean','Confirm rights and audience first.');
        job.kids=input.kids;
        delete job.needsReview;
      }
      if(job.approval?.targets)requireValue(JSON.stringify(targets)===JSON.stringify(Object.fromEntries(Object.entries(job.approval.targets).filter(([k])=>!job.sent[k]))),'Original destinations changed.');
      const rules=Object.entries(job.approval?.campaigns||{}).filter(([k])=>!job.sent[k]);
      requireValue(!rules.length||(rules.length===Object.keys(targets).length&&rules.every(([k,r])=>targets[k]===r.accountId)),'Campaign destinations changed.');
      job.targets = targets;
      job.status = 'queued';
    } else if (action === 'remove') {
      requireValue(job && ['held','queued'].includes(job.status) && !Object.keys(job.sent).length, 'Only unsent drafts can be removed.');
      state.jobs.splice(state.jobs.indexOf(job),1);
      removeMedia(job.id);
    } else if (action === 'automate') {
      const targets = Object.fromEntries(platforms.filter(k=>p.accounts[k]?.enabled).map(k=>[k,p.accounts[k].id]));
      requireValue(durable && library.ready() && Object.keys(targets).length &&
        JSON.stringify(input.targets)===JSON.stringify(targets),'Check library and enabled destinations.');
      requireValue(Number.isInteger(input.duration) && input.duration>=3 && input.duration<=60 &&
        Number.isInteger(input.interval) && input.interval>=15 && input.interval<=10080,'Check duration and posting interval.');
      requireValue(!input.captions || env.GROQ_API_KEY,'Configure captions first.');
      requireValue(!p.running,'Pause this profile before changing automation.');
      p.automation={targets,duration:input.duration,captions:!!input.captions,review:!!input.review,scan:0,message:'Waiting for first scan.'};
      p.interval=input.interval;
      p.running=true;
    } else if (action === 'start') {
      requireValue(durable && state.jobs.some(j => j.profile===profile && j.status==='queued'), 'Assign a draft before starting.');
      requireValue(Number.isInteger(input.interval) && input.interval >= 15 && input.interval <= 10080, 'Choose 15–10080 minutes.');
      p.interval = input.interval;
      p.running = true;
    } else if (action === 'pause' || action === 'stop') {
      p.running = false;
      delete p.automation;
      if (active?.profile===profile && active.scanning) active.controller.abort();
      if (action === 'stop') hold(profile);
    } else throw Object.assign(new Error('Invalid studio action.'),{status:400});
    save();
    return snapshot();
  }
  function video(id) {
    const row = db.prepare('SELECT video FROM media WHERE id=?').get(id);
    return row && Buffer.from(row.video);
  }
  async function scan() {
    const profile=profiles.find(key=>{
      const p=state.profiles[key];
      return p.running && p.automation && Math.max(p.next,p.automation.scan)<=Date.now() &&
        !state.jobs.some(j=>j.profile===key && (j.status==='queued'||(j.status==='held'&&j.approval)));
    });
    if (!profile) return;
    const p=state.profiles[profile], config=p.automation;
    const controller=new AbortController();
    active={profile,controller,scanning:true};
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(210000)]);
    config.scan=Date.now()+15*60000;
    config.message='Checking approved videos…';
    try {
      const found=await library.next(topics[profile],state.jobs,config,signal);
      signal.throwIfAborted();
      if (!p.running || p.automation!==config) return;
      if (!found) { config.message='No new approved match. Checking again in 15 minutes.'; return; }
      queue(profile,found.meta,found.video);
      const job=state.jobs.at(-1);
      job.approval=found.approval;
      job.targets=config.targets;
      job.status=config.review?'held':'queued';
      config.message='Prepared '+job.title;
    } catch(error) {
      if (!controller.signal.aborted) config.message=(error.library?error.message:'Check the library, video and queue space.')+' Retry in 15 minutes.';
    } finally { active=undefined; save(); }
  }
  async function tick() {
    if (active || !durable) return;
    const job = state.jobs.find(j => j.status==='queued' && state.profiles[j.profile].running && state.profiles[j.profile].next <= Date.now());
    if (!job) return scan();
    const p = state.profiles[job.profile];
    const controller = new AbortController();
    active = {profile:job.profile,controller};
    const link = code();
    try {
      job.status = 'sending';
      save();
      const bytes = video(job.id);
      if (!bytes) throw new Error('Missing clip');
      for (const [platform,id] of Object.entries(job.targets)) {
        if (job.approval && !await library.valid(job.approval,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]))) {
          throw new Error('Source permission expired or changed.');
        }
        const account = p.accounts[platform];
        if (!account?.enabled || account.id !== id || controller.signal.aborted) throw new Error('Destination changed');
        if (job.sent[platform]) continue;
        const rule=job.approval?.campaigns?.[platform];
        let info;
        if(rule){
          if(rule.accountId!==id || !browser)throw Error('Check campaign destination.');
          try{info=await browser.check(rule.campaign);}
          catch{job.status='held';job.notice='Open Content Rewards and check that the campaign is accepting clips. Reassign to resume.';p.running=false;delete p.automation;save();return;}
        }
        controller.signal.throwIfAborted();
        delete job.notice;
        if (platform === 'instagram' && env.WAYPOINT_PUBLIC_URL) mediaLinks.set(link,job.id);
        const started=Date.now();
        const result = await providers.publish(platform, {...account,token:unseal(account.token)}, job, bytes,
          env.WAYPOINT_PUBLIC_URL + '/delivery/' + link, AbortSignal.any([controller.signal, AbortSignal.timeout(270000)]));
        const receipt=typeof result==='object'?result?.id:result;
        if (!receipt) throw new Error('Missing publication receipt');
        const label=platform==='youtube'?'YouTube':'Instagram';
        let url;
        try{if(result.url)url=clipUrl(result.url,label);}catch{}
        const at=Number.isFinite(result.at)?Math.min(started,result.at):started;
        job.sent[platform] = {id:String(receipt),destination:id,name:account.name,at,url};
        save();
        if(rule){
          state.rewards??=[];
          const entry={profile:job.profile,jobId:job.id,platform:label,title:job.title,campaign:rule.campaign,info,
            status:url?'submitting':'draft',url,publishedAt:at};
          state.rewards.push(entry);
          save();
          try{
            if(!url)throw Error('No verified post link.');
            const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(70000)]);
            await browser.submit(entry,signal);
            Object.assign(entry,{status:'pending',submittedAt:Date.now(),evidence:'Success message seen on the campaign form. Verify in dashboard.'});
          }catch{
            entry.status=url?'published':'draft';
            entry.attention='Check the post and Content Rewards dashboard now. Submission unconfirmed. No automatic retry.';
            job.notice=entry.attention;
            p.running=false;
            delete p.automation;
            job.status=Object.keys(job.targets).every(k=>job.sent[k])?'published':'held';
            save();return;
          }
          save();
        }
      }
      job.status = 'published';
      p.next = Date.now() + p.interval*60000;
      save();
      removeMedia(job.id);
    } catch {
      job.status = 'review';
      p.running = false;
      delete p.automation;
      save();
    } finally {
      mediaLinks.delete(link);
      active = undefined;
    }
  }
  async function starter(profile) {
    requireValue(profiles.includes(profile) && !active,'Choose a profile and wait for the current task to finish.');
    const controller=new AbortController();
    active={profile,controller,scanning:true};
    try {
      const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(165000)]);
      const found=await library.sample(topics[profile],state.jobs,signal);
      signal.throwIfAborted();
      return queue(profile,found.meta,found.video,true);
    } catch (error) {
      if(error.status) throw error;
      throw Object.assign(new Error(error.library?error.message:'Could not retrieve or render this recording.'),{status:422});
    } finally {active=undefined;}
  }
  async function reward(input,fetchPage=fetch) {
    const {profile,platform,jobId,action}=input;
    requireValue(profiles.includes(profile)&&rewardPlatforms.includes(platform),'Select a profile and platform.');
    if(action==='preview'){
      try{return await readPublicCampaign(input.url,fetchPage);}
      catch{requireValue(false,'Check the Content Rewards campaign link and your internet connection.');}
    }
    state.rewards??=[];
    const matches=x=>x.profile===profile&&x.platform===platform&&x.jobId===jobId;
    const job=state.jobs.find(j=>j.profile===profile&&j.id===jobId);
    requireValue(job || (action!=='link' && state.rewards.some(matches)),'Choose an existing clip.');
    try {
      if(action==='link'){
        const url=campaignUrl(input.url);
        const info=await readPublicCampaign(url,fetchPage);
        requireValue(!job.approval?.campaigns?.[platform.toLowerCase()],'This campaign is bound to the approved source.');
        const current=state.rewards.find(matches);
        requireValue(state.jobs.includes(job)&&(!current||current.status==='draft'),'This entry cannot be changed.');
        const entry={profile,jobId,platform,title:job.title,campaign:url,info,status:'draft'};
        if(current)Object.assign(current,entry);else state.rewards.push(entry);
      }else{
        const entry=state.rewards.find(matches);
        requireValue(entry,'Link the campaign first.');
        if(action==='published'){
          requireValue(input.confirmed===true,'Check the campaign, account, rights, approval and disclosures.');
        }
        const next=recordState(entry,action,input);
        if(action==='published')requireValue(!state.rewards.some(x=>x.url===next.url),'This post is already tracked.');
        if(action==='paid'){
          requireValue(Number.isSafeInteger(input.cents)&&input.cents>0&&input.cents<100000000,'Enter the confirmed amount in USD.');
          next.cents=input.cents;
        }
        Object.assign(entry,next);
        if(action==='pending'){delete entry.attention;if(job)delete job.notice;}
      }
      save();
      return snapshot();
    }catch(error){
      requireValue(false,error instanceof TypeError?'Check the link or retry the public campaign lookup.':error.message);
    }
  }
  return { snapshot, queue, callback, command, tick, video, starter, reward,
    delivery: link => mediaLinks.has(link) ? video(mediaLinks.get(link)) : null,
    close() { active?.controller.abort(); if (!active) db.close(); }
  };
}
