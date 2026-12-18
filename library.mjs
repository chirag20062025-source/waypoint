import {inbox} from './inbox.mjs';
import {get} from 'node:https';
import {resolve4} from 'node:dns/promises';
import {createHash} from 'node:crypto';
import {parsePublicHosts, publicAddress} from './public-proxy.mjs';
import {renderHighlight} from './clips.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const excluded = /\b(cricket|ipl|wicket|batsman|t20)\b/i;
const catalog=[
  {topic:'basketball',path:'2/2d/Basketpass.webm',title:'Watch the pass, not the ball',
    sha256:'a5d909156fef2abcf08428aaea2f15a234d9d7ac9aadd81f57a01e2b7dc2b1eb'},
  {topic:'motivation',path:'2/2d/Flight_over_clouds.webm',title:'One small step. Then another.',
    sha256:'b9fb9f05b919a6f45248fdfd463bde2421fbd1c33d31560a8c3d124d232298f2'},
  {topic:'gaming',path:'3/31/EffectofDragForce.webm',title:'How drag changes your jump',
    sha256:'b1615e48a5800c26ad9a724738630bcb4cd2954582699578811c356506c375a2'}
];
const fail = message => {throw Object.assign(new Error(message),{library:true});};

async function read(url, limit, signal, headers={}) {
  const address = publicAddress(await resolve4(url.hostname));
  if (!address) fail('Library address rejected.');
  signal.throwIfAborted();
  const res = await new Promise((resolve,reject)=>{
    get(url,{signal,headers,family:4,agent:false,lookup:(_host,_options,done)=>done(null,address,4)},resolve).on('error',reject);
  });
  if (res.statusCode===404 && url.pathname.endsWith('.mp4')) { res.destroy(); return null; }
  if (res.statusCode!==200 || Number(res.headers['content-length'])>limit) {
    res.destroy();
    fail(url.hostname==='www.googleapis.com'?'Check YouTube key and quota.':'Check library access and file size.');
  }
  const parts=[];
  let size=0;
  for await (const part of res) {
    size+=part.length;
    if(size>limit) fail('Library file too large.');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

export function createLibrary(env,download=read,render=renderHighlight) {
  const root = env.WAYPOINT_LIBRARY_URL;
  const local=env.WAYPOINT_LOCAL_STUDIO==='1'&&env.WAYPOINT_INBOX?inbox(env.WAYPOINT_INBOX,env,render):null;
  async function sample(topics,jobs,signal){
    const item=catalog.find(x=>topics.includes(x.topic)&&!jobs.some(j=>j.source===x.sha256));
    if(!item) fail('No unused starter in this profile. Check your queue.');
    const bytes=await download(new URL('https://upload.wikimedia.org/wikipedia/commons/'+item.path),
      8*1024*1024,signal,{'User-Agent':'WaypointStudio/1.0 (https://github.com/chirag20062025-source/waypoint/)'});
    if(!bytes || digest(bytes)!==item.sha256) fail('The original is unavailable or changed.');
    const video=await render(bytes,12,signal,null,item.title);
    const credit='CC0 recording · https://commons.wikimedia.org/wiki/File:'+item.path.split('/').at(-1);
    return {video,meta:{title:item.title,topic:item.topic,source:item.sha256,description:credit+'\n#'+item.topic+' #Shorts #Reels',rights:true,kids:false}};
  }
  function ready(){
    if(local&&!root)return true;
    try {
      const url=new URL(root);
      return !!env.YOUTUBE_API_KEY && url.protocol==='https:' && !url.username && !url.password &&
        !url.port && !url.search && !url.hash && url.pathname.endsWith('/') && parsePublicHosts(url.hostname).size===1;
    } catch {return false;}
  }
  async function entries(signal){
    if(!ready()) fail('Configure the creator library and YouTube key.');
    const list=JSON.parse((await download(new URL('approved.json',root),256*1024,signal)).toString());
    if(!Array.isArray(list)||list.length>500) fail('Check approved.json format and size.');
    return list.filter(x=>x?.authorized===true &&
      ((typeof x.video==='string' && /^[\w-]{11}$/.test(x.video) && /^[a-f0-9]{64}$/.test(x.sha256) && !x.playlist) ||
       (typeof x.playlist==='string' && /^PL[\w-]{10,60}$/.test(x.playlist) && !x.video && !x.sha256)) &&
      /^UC[\w-]{22}$/.test(x.channel) &&
      typeof x.kids==='boolean' && typeof x.credit==='string' && x.credit.trim() && x.credit.length<=500 &&
      Date.parse(x.expires)>Date.now() && !excluded.test(x.credit));
  }
  async function playlist(rule,signal){
    const url=new URL('https://www.googleapis.com/youtube/v3/playlistItems');
    url.search=new URLSearchParams({part:'contentDetails',playlistId:rule.playlist,maxResults:'50'});
    const data=JSON.parse((await download(url,512*1024,signal,{'X-Goog-Api-Key':env.YOUTUBE_API_KEY})).toString());
    return data.items.map(item=>item.contentDetails?.videoId).filter(id=>typeof id==='string'&&/^[\w-]{11}$/.test(id));
  }
  async function next(topics,jobs,options,signal){
    if(local){const item=await local.next(topics,jobs,options,signal);if(item||!root||!env.YOUTUBE_API_KEY)return item;}
    const approved=(await entries(signal)).filter(x=>topics.includes(x.topic));
    const list=[];
    if(approved.filter(x=>x.playlist).length>6) fail('Use up to six playlists per profile.');
    for(const rule of approved){
      const ids=rule.playlist?await playlist(rule,signal):[rule.video];
      for(const video of ids){
        if(!jobs.some(j=>(rule.sha256 && j.source===rule.sha256)||j.approval?.video===video))
          list.push({...rule,video});
      }
    }
    let attempts=0;
    for(let i=0;i<list.length;i+=50){
      const group=list.slice(i,i+50);
      const url=new URL('https://www.googleapis.com/youtube/v3/videos');
      url.search=new URLSearchParams({part:'snippet,status',id:group.map(x=>x.video).join(',')});
      const videos=JSON.parse((await download(url,2*1024*1024,signal,{'X-Goog-Api-Key':env.YOUTUBE_API_KEY})).toString()).items;
      for(const {id,snippet:s,status} of videos){
        const item=group.find(x=>x.video===id&&x.channel===s?.channelId);
        if(!item || status?.privacyStatus!=='public'||status.uploadStatus!=='processed'||
          !s.title || excluded.test([s.title,s.channelTitle,s.description].join(' '))) continue;
        if(++attempts>50) return;
        const bytes=await download(new URL(id+'.mp4',root),32*1024*1024,signal);
        if(!bytes) continue;
        const hash=digest(bytes);
        if((item.sha256 && hash!==item.sha256)||bytes.toString('ascii',4,8)!=='ftyp') fail('Original failed integrity check.');
        if(jobs.some(j=>j.source===hash)) continue;
        if(options.captions&&!env.GROQ_API_KEY) fail('Server captions key missing.');
        const video=await render(bytes,options.duration,signal,options.captions?env.GROQ_API_KEY:null);
        const meta={topic:item.topic,source:hash,rights:true,kids:item.kids,
          title:s.title.replace(/[<>]/g,'').slice(0,95),
          description:item.credit+'\nhttps://www.youtube.com/watch?v='+id+'\n#'+item.topic+' #Shorts #Reels'};
        return {video,meta,approval:{video:id,signature:digest(JSON.stringify(item))}};
      }
    }
  }
  async function valid(approval,signal){
    if(approval.local)return !!local && local.valid(approval,signal);
    const rule=(await entries(signal)).find(x=>digest(JSON.stringify({...x,video:approval.video}))===approval.signature);
    return !!rule && (!rule.playlist || (await playlist(rule,signal)).includes(approval.video));
  }
  return {ready,next,valid,sample};
}
