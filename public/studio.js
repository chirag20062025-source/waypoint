'use strict';
(() => {
  const studio = byId('studio');
  const launch = document.createElement('button');
  launch.textContent = 'Clip studio';
  launch.id = 'studio-launch';
  byId('ai-mode').after(launch);
  let profile = 'sports';
  let snapshot;
  let processing;
  let waiting = location.hash === '#studio';
  const pending = new Map();
  let previewUrl;
  function releasePreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
  }
  const platforms = { youtube:'YouTube', instagram:'Instagram' };
  const topicNames = {sports:['football','basketball','american','tennis'],motivation:['motivation'],gaming:['gaming']};
  const topic = byId('clip-topic');
  const topics = [...topic.options];
  const sources = byId('discover-form');
  const original = sources.parentElement;
  const status = byId('studio-state');
  byId('review-queue').onclick=async()=>{
    try{await update(); byId('refresh-studio').scrollIntoView();}
    catch(error){status.textContent=error.message;}
  };
  byId('starter').onclick=async()=>{
    const message=byId('starter-state');
    byId('starter').disabled=true;
    const selected=profile;
    message.textContent='Fetching and editing on the server…';
    try {
      const data=await api('/api/studio/starter','POST',{profile:selected});
      if (!studio.open) return;
      snapshot=data;
      draw();
      if(profile===selected){
        message.textContent='Ready for review. Nothing has been posted.';
        byId('refresh-studio').scrollIntoView();
      }
    } catch(error){if(profile===selected) message.textContent=error.message;}
    finally {byId('starter').disabled=false;}
  };
  byId('batch-publish').onchange = () => {
    byId('prepare').textContent = byId('batch-publish').checked ? 'Start automation' : 'Create drafts';
  };

  function element(tag,text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }
  function button(label, handle, disabled = false) {
    const control = element('button',label);
    control.type = 'button';
    control.disabled = disabled;
    control.onclick = async () => {
      control.disabled = true;
      try { await handle(); }
      catch(error) { status.textContent = error.message; }
      finally { control.disabled = false; }
    };
    return control;
  }
  const command = (action, fields = {}) => api('/api/studio','POST',{action,profile,...fields});
  async function update(action, fields) {
    if (['stop','pause','confirm','disconnect','enable'].includes(action)) processing?.abort();
    const data = action ? await command(action,fields) : await api('/api/studio');
    if (!studio.open) return;
    snapshot = data;
    draw();
  }
  function accountRow(platform,p) {
    const row = element('div','');
    row.className = 'destination';
    const account = p.accounts[platform];
    row.append(element('strong',platforms[platform]),element('p',account?account.name+' · '+account.id:'Not connected'));
    const slot = profile + platform;
    row.append(button(account ? 'Change' : 'Connect',async () => {
      if(localEdition&&platform==='instagram'){
        const id=row.querySelector('[name=ig-id]').value.trim();
        const field=row.querySelector('[name=ig-token]');
        const token=field.value.trim();field.value='';
        if(!id||!token)throw Error('Enter the professional Instagram ID and Meta access token.');
        const selected=profile;
        const flow=await command('connect',{platform});
        await api('/api/studio/local','POST',{action:'instagram',flow:flow.token,id,token});
        if(selected!==profile)return;
        pending.set(slot,flow);draw();return;
      }
      const popup = window.open('about:blank','_blank');
      if (popup) popup.opener = null;
      try {
        const flow = await command('connect',{platform});
        pending.set(slot,flow);
        if (popup) popup.location.replace(flow.url);
        draw();
      } catch(error) { popup?.close(); throw error; }
    },!snapshot.ready[platform]));
    if(localEdition&&platform==='instagram'){
      for(const [name,label] of [['ig-id','Instagram professional account ID'],['ig-token','Meta user access token']]){
        const field=document.createElement('input');field.name=name;field.placeholder=label;field.autocomplete='off';
        field.type=name==='ig-token'?'password':'text';field.setAttribute('aria-label',label);row.append(field);
      }
    }
    if (pending.has(slot)) {
      const flow = pending.get(slot);
      const link = element('a','Open sign-in');
      if(flow.url)link.href=flow.url;else link.hidden=true;
      link.target = '_blank';
      link.rel = 'noreferrer noopener';
      row.append(link,button('Verify account',async () => {
        const current = profile;
        const {candidate} = await command('confirm',{platform,token:flow.token});
        if (profile !== current || !confirm('Use '+candidate.name+' ('+candidate.id+') for '+current+'? This pauses queued posts.')) return;
        pending.delete(slot);
        await update('confirm',{platform,token:flow.token,accountId:candidate.id});
      }));
    }
    if (account) {
      row.append(button(account.enabled ? 'Disable' : 'Enable',()=>update('enable',{platform,enabled:!account.enabled})),
        button('Disconnect',async () => {
          if (!confirm('Disconnect '+account.name+' and hold pending posts?')) return;
          pending.delete(slot);
          await update('disconnect',{platform});
        }));
    }
    return row;
  }
  function draw() {
    releasePreview();
    if(localEdition){byId('studio-phone').textContent='Private on this laptop. Use a Google Desktop OAuth client and a Facebook-linked professional Instagram account. Phone access is off.';}
    const p = snapshot.profiles[profile];
    const jobs = snapshot.jobs.filter(job=>job.profile===profile);
    renderRewards(snapshot,profile,jobs,async input=>{
      const data=await api('/api/studio/rewards','POST',input);
      if(studio.open&&input.profile===profile){snapshot=data;draw();}
    });
    status.textContent = p.running ? 'Running · next eligible '+new Date(Math.max(p.next,Date.now())).toLocaleString() :
      'Publishing paused · '+jobs.filter(job=>job.status==='queued').length+' queued';
    byId('destinations').replaceChildren(...Object.keys(platforms).map(platform=>accountRow(platform,p)));
    byId('studio-setup').textContent = !snapshot.durable ? 'Preview mode. Drafts expire on server restart. Persistent storage and OAuth setup are required to publish.' :
      Object.values(snapshot.ready).every(Boolean) ? 'Changing accounts holds queued posts until you assign them again.' : localEdition?'Save your Google Desktop client file as Waypoint-Local/private/youtube-client.json and restart. Instagram uses Meta API access.':'Configure the missing OAuth providers to connect accounts.';
    byId('interval').value = p.interval;
    byId('start-posts').disabled = p.running || !jobs.some(job=>job.status==='queued');
    byId('pause-posts').disabled = !p.running;
    byId('stop-posts').disabled = !p.running && !jobs.some(job=>job.status==='queued');
    const targets = Object.fromEntries(Object.keys(platforms).filter(k=>p.accounts[k]?.enabled).map(k=>[k,p.accounts[k].id]));
    const watch=byId('watch-library');
    const missing=[];
    if(!snapshot.durable) missing.push('persistent storage');
    if(!snapshot.libraryReady) missing.push('approved source library and YouTube API key');
    if(!Object.keys(targets).length) missing.push('an enabled destination');
    byId('library-status').textContent = missing.length ? 'Needs '+missing.join(', ')+'.' :
      p.automation?.message || 'Scan approved originals and prepare highlights even when this tab closes.';
    watch.disabled=!!missing.length || p.running;
    byId('auto-length').value=p.automation?.duration||30;
    byId('auto-captions').disabled=!snapshot.captionsReady;
    byId('auto-captions').checked=!!p.automation?.captions;
    byId('review-each').checked=p.automation?.review??true;
    watch.onclick=async()=>{
      const names=Object.keys(targets).map(k=>platforms[k]+' '+p.accounts[k].name).join(', ');
      const review=byId('review-each').checked;
      if(!confirm((review?'Hold new clips for review and publish assigned drafts':'Automatically publish new approved highlights and assigned drafts')+' publicly to '+names+' until paused or stopped?')) return;
      watch.disabled=true;
      try {await update('automate',{targets,interval:Number(byId('interval').value),
        duration:Number(byId('auto-length').value),captions:byId('auto-captions').checked,review});}
      catch(error){status.textContent=error.message;watch.disabled=false;}
    };
    byId('batch-publish').disabled = !snapshot.durable || !Object.keys(targets).length;
    if (byId('batch-publish').disabled) byId('batch-publish').checked = false;
    byId('batch-publish').onchange();
    const list = byId('jobs');
    list.replaceChildren();
    if (!jobs.length) list.append(element('p','No clips in this profile yet.'));
    for (const job of jobs) {
      const row = element('article','');
      row.append(element('strong',job.title),element('p',job.status+' · '+new Date(job.created).toLocaleString()));
      if(job.notice)row.append(element('p',job.notice));
      for (const [platform,receipt] of Object.entries(job.sent)) {
        row.append(element('p',platforms[platform]+' · '+receipt.name+' · '+receipt.id));
      }
      if (job.status==='review') row.append(element('p','Check provider history before posting again. No automatic retry.'));
      if (job.status!=='published') row.append(button('Preview',async () => {
        const res = await fetch('/api/studio/draft/'+job.id,{headers:{'x-waypoint-tab':saved.id}});
        if (!res.ok) throw new Error('Draft unavailable.');
        const blob = await res.blob();
        if (!row.isConnected || !studio.open) return;
        releasePreview();
        list.querySelectorAll('video,a[download]').forEach(node=>node.remove());
        previewUrl = URL.createObjectURL(blob);
        const player = document.createElement('video');
        player.controls = true;
        player.src = previewUrl;
        const download = element('a','Download MP4');
        download.download = 'waypoint-highlight.mp4';
        download.href = previewUrl;
        row.append(player,download);
      }));
      const audience=element('select','');
      if(job.status==='held'&&job.needsReview){
        row.append(element('p',job.description),element('p','Check rights to the recording, people, brands and game assets before approving.'));
        audience.setAttribute('aria-label','Audience for '+job.title);
        audience.append(new Option('Choose audience',''),new Option('Made for kids','yes'),new Option('Not made for kids','no'));
        row.append(audience);
      }
      if (job.status==='held') row.append(button('Approve & assign',async () => {
        const names = Object.keys(targets).map(k=>platforms[k]+' '+p.accounts[k].name).join(', ');
        if(job.needsReview&&!audience.value){audience.focus();return;}
        if (confirm('I have permission to publish this clip. Queue for '+names+'? '+(p.running?'Publishing is active.':'Press Start to publish.'))) await update('assign',{jobId:job.id,targets,rights:true,kids:audience.value==='yes'});
      },!Object.keys(targets).length));
      if (['held','queued'].includes(job.status)) row.append(button('Remove',async () => {
        if (confirm('Remove this unsent draft?')) await update('remove',{jobId:job.id});
      }));
      list.append(row);
    }
  }
  function choose(next) {
    if (processing) return;
    profile = next;
    byId('starter-state').textContent='';
    byId('starter-info').textContent=({sports:'Basketball pass',motivation:'Flight over clouds',gaming:'Game physics demonstration'})[profile]+' · One CC0 recording from Wikimedia Commons. Edited without audio and held for review.';
    for (const item of document.querySelectorAll('[data-profile]')) item.setAttribute('aria-pressed',String(item.dataset.profile===profile));
    topic.replaceChildren(...topics.filter(item=>topicNames[profile].includes(item.value)));
    byId('discover-results').replaceChildren();
    byId('discover-status').textContent = '';
    byId('batch').reset();
    byId('batch-result').textContent = '';
    if (snapshot) draw();
  }
  async function open() {
    if (!authenticated) { waiting=true; byId('access').focus(); return; }
    waiting=false;
    byId('studio-close').textContent = id ? 'Close' : 'Sign out';
    byId('sources').append(sources);
    studio.showModal();
    choose(profile);
    try { await update(); } catch(error) { status.textContent = error.message; }
  }
  if(localEdition){
    document.addEventListener('waypoint-helper',async e=>{
      if(!authenticated)return;
      try{
        const job=await api('/api/studio/helper','POST',JSON.parse(e.detail));
        if(job.id)document.dispatchEvent(new CustomEvent('waypoint-job',{detail:JSON.stringify(job)}));
      }catch{status.textContent='Reconnect the Chrome helper after signing in.';}
    });
    byId('local-inbox').hidden=false;
    byId('inbox-save').onclick=async()=>{
      const message=byId('inbox-message'),file=byId('footage').files[0];
      const accounts=snapshot.profiles[profile].accounts;
      const targets=Object.fromEntries(Object.keys(platforms).filter(k=>accounts[k]?.enabled).map(k=>[k,accounts[k].id]));
      if(!Object.keys(targets).length||byId('footage').files.length!==1||!byId('rights').checked||!byId('audience').value||!byId('inbox-expires').value){
        message.textContent='Enable accounts and check the file, rights, audience and expiry.';return;
      }
      const meta={profile,targets,topic:topic.value,authorized:true,kids:byId('audience').value==='kids',title:byId('inbox-title').value,
        description:byId('credit').value,expires:new Date(byId('inbox-expires').value).toISOString(),accepted:byId('inbox-rewards').checked};
      if(meta.accepted)meta.url=byId('reward-url').value;
      if(!confirm('Allow clipping and public posting when automation runs for '+profile+' to '+Object.keys(targets).map(k=>accounts[k].name).join(', ')+(meta.accepted?' and submission to '+meta.url:' without a rewards submission')+'?'))return;
      byId('inbox-save').disabled=true;
      try{
        const r=await fetch('/api/studio/inbox',{method:'POST',headers:{'x-waypoint-tab':saved.id,'content-type':'video/mp4','x-clip-meta':encodeURIComponent(JSON.stringify(meta))},body:file});
        const data=await r.json();
        if(!r.ok)throw Error(data.error);
        byId('batch').reset();
        message.textContent='Approved. Start local automation in this profile or wait for the next scan.';
      }catch(e){message.textContent=e.message;}
      finally{byId('inbox-save').disabled=false;}
    };
    const box=byId('rewards-box');
    const login=button('Open Content Rewards sign-in',async()=>{
      await api('/api/studio/local','POST',{action:'login'});
      status.textContent='Sign in personally in the separate Chrome window and leave it open.';
    });
    box.querySelector('summary').after(login);
    byId('library-status').before(element('p','Under Sources, choose Add an original for automatic clipping. Keep Windows awake. Campaigns require a signed-in Content Rewards window.'));
  }
  launch.onclick = open;
  byId('studio-close').onclick = () => studio.close();
  studio.onclose = () => {
    releasePreview();
    processing?.abort();
    if (!id && authenticated) {
      api('/api/access','DELETE').catch(()=>{});
      reset();
      waiting = location.hash === '#studio';
    }
    original.insertBefore(sources,byId('clip-form'));
    topic.replaceChildren(...topics);
  };
  document.addEventListener('waypoint-state',()=>{
    if (authenticated && waiting) open();
    if (!authenticated && studio.open) studio.close();
    if (!authenticated) { pending.clear(); snapshot=undefined; }
  });
  for (const item of document.querySelectorAll('[data-profile]')) item.onclick = ()=>choose(item.dataset.profile);
  for (const action of ['start','pause','stop','refresh']) {
    byId(action==='refresh'?'refresh-studio':action+'-posts').onclick = async () => {
      if (action==='start' && !confirm('Publish assigned clips publicly on the selected accounts, starting when due?')) return;
      try { await update(action==='refresh' ? null : action,{interval:Number(byId('interval').value)}); }
      catch(error) { status.textContent = error.message; }
    };
  }
  byId('abort-batch').onclick = () => processing?.abort();
  byId('batch').onsubmit = async event => {
    event.preventDefault();
    if (processing || !authenticated) return;
    let files = [...byId('footage').files];
    const category = topic.value;
    const categoryName = topic.selectedOptions[0].textContent;
    const credit = byId('credit').value.trim();
    const duration = byId('length').value;
    const subtitles = byId('subtitles').checked;
    const kids = byId('audience').value === 'kids';
    const info = byId('batch-result');
    const owner = saved.id;
    const publish = byId('batch-publish').checked && !byId('batch-publish').disabled;
    const interval = Number(byId('interval').value);
    const accounts = snapshot?.profiles[profile].accounts || {};
    const targets = Object.fromEntries(Object.keys(platforms).filter(k=>accounts[k]?.enabled).map(k=>[k,accounts[k].id]));
    if (publish) {
      const names = Object.keys(targets).map(k=>platforms[k]+' '+accounts[k].name).join(', ');
      if (!confirm('Process and publish this batch publicly to '+names+'? This also resumes assigned clips for this profile.')) return;
    }
    processing = new AbortController();
    byId('prepare').disabled = true;
    byId('abort-batch').hidden = false;
    let done = 0;
    try {
      let match;
      if (byId('match-discovery').checked) {
        info.textContent = 'Matching approved originals to YouTube results…';
        const found = await api('/api/clip/discover','POST',{topic:category,days:Number(byId('clip-days').value)},undefined,processing.signal);
        if (!found.configured) throw new Error('Automatic matching requires the server YouTube API key.');
        const originals = new Map(files.map(file=>[file.name.replace(/\.mp4$/i,''), file]));
        match = found.items.find(item=>originals.has(item.video));
        if (!match) throw new Error('No matching original. Name each MP4 with its YouTube video ID.');
        files = [originals.get(match.video)];
      }
      for (const file of files) {
        if (file.size>32*1024*1024) throw new Error('Each file must fit within 32 MiB.');
        const title = (match?.title || file.name.replace(/\.mp4$/i,'').replace(/[_-]+/g,' ')).trim().slice(0,95);
        if (/\b(cricket|ipl|t20|wicket)\b/i.test(title)) throw new Error('Remove cricket videos first.');
        info.textContent = 'Processing '+(done+1)+' of '+files.length+' · '+title;
        const signal = AbortSignal.any([processing.signal,AbortSignal.timeout(190000)]);
        const digest = await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
        const source = Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
        const headers = {'x-waypoint-tab':owner,'content-type':'video/mp4'};
        const clip = await fetch('/api/clip',{method:'POST',body:file,signal,headers:{...headers,
          'x-clip-mode':'highlight','x-clip-duration':duration,'x-clip-start':'0','x-clip-subtitles':subtitles?'yes':'no'}});
        if (!clip.ok) throw new Error((await clip.json()).error);
        const blob = await clip.blob();
        const meta = {topic:category,profile,source,title,rights:true,kids,
          description:(match ? match.channel+' · https://www.youtube.com/watch?v='+match.video+'\n' : '')+credit+'\n#'+categoryName.replace(/[^a-zA-Z]/g,'')+' #Shorts #Reels'};
        const result = await fetch('/api/studio/queue',{method:'POST',signal,body:blob,
          headers:{...headers,'x-clip-meta':encodeURIComponent(JSON.stringify(meta))}});
        const data = await result.json();
        if (!result.ok) throw new Error(data.error);
        snapshot = data;
        if (publish && !processing.signal.aborted) {
          const jobId = data.jobs.find(job=>job.source===source).id;
          signal.throwIfAborted();
          snapshot = await command('assign',{jobId,targets});
          signal.throwIfAborted();
          snapshot = await command('start',{interval});
        }
        draw();
        done++;
      }
      info.textContent = publish ? done+' clips queued for publishing.' : done+' drafts ready. Review and assign destinations.';
    } catch(error) { info.textContent = done+' saved. '+(processing.signal.aborted?'Stopped.':error.message); }
    finally { processing=undefined; byId('prepare').disabled=false; byId('abort-batch').hidden=true; }
  };
})();
