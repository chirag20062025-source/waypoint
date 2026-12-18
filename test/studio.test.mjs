import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStudio } from '../studio.mjs';
import { socialProviders } from '../social.mjs';
import { subtitlesFor } from '../clips.mjs';
import { createLibrary } from '../library.mjs';
import { createHash } from 'node:crypto';

const settings = {
  WAYPOINT_PUBLIC_URL:'https://example.org', WAYPOINT_STUDIO_KEY:'x'.repeat(40),
  YOUTUBE_CLIENT_ID:'fixture', YOUTUBE_CLIENT_SECRET:'fixture',
  INSTAGRAM_CLIENT_ID:'fixture', INSTAGRAM_CLIENT_SECRET:'fixture', INSTAGRAM_API_VERSION:'v25.0'
};
const source = name => Buffer.from('0000ftyp'+name);
const meta = topic => ({ topic, title:'Test highlight', description:'Approved test source', kids:false, rights:true });

function fixture(t, publish, library) {
  const folder = mkdtempSync(join(tmpdir(),'waypoint-queue-'));
  const env = {...settings, WAYPOINT_STUDIO_DIR:folder};
  const providers = {available:()=>true,begin:()=>({url:'https://example.org',verifier:'example'}),
    connect:async (_,id)=>({name:'Channel '+id,id,token:'private-test-secret'}), publish};
  let studio = createStudio(env,providers,library);
  t.after(()=>{studio.close();rmSync(folder,{recursive:true,force:true});});
  return {studio,folder,reopen(){studio.close(); studio=createStudio(env,providers,library);return studio;}};
}

async function connect(studio,profile,platform,id) {
  const base = {profile,platform};
  const {token} = studio.command({...base,action:'connect'});
  await studio.callback(platform,token,id);
  assert.equal(studio.command({...base,action:'confirm',token}).candidate.id,id);
  studio.command({...base,action:'confirm',token,accountId:id});
  studio.command({...base,action:'enable',enabled:true});
}

test('three profiles publish only to assigned identities, preserve receipts and block duplicates',async t=>{
  const posts = [];
  const f = fixture(t,async (platform,account,job,video,url)=>{
    assert.equal(account.token,'private-test-secret');
    if(platform==='instagram') assert.deepEqual(f.studio.delivery(url.split('/').pop()),video);
    posts.push([platform,account.id,job.profile]);
    return 'receipt-'+posts.length;
  });
  const s = f.studio;
  for (const [profile,topic] of [['sports','tennis'],['motivation','motivation'],['gaming','gaming']]) {
    await connect(s,profile,'youtube',profile+'-yt');
    await connect(s,profile,'instagram',profile+'-ig');
    const jobId = s.queue(profile,meta(topic),source(topic)).jobs[0].id;
    s.command({profile,jobId,action:'assign',targets:{youtube:profile+'-yt',instagram:profile+'-ig'}});
    s.command({profile,action:'start',interval:45});
    await Promise.all([s.tick(),s.tick()]);
    assert.equal(s.snapshot().jobs[0].status,'published');
    assert.equal(s.video(jobId),undefined);
  }
  assert.equal(posts.length,6);
  assert.ok(posts.every(([,id,profile])=>id.startsWith(profile)));
  assert.equal(JSON.stringify(s.snapshot()).includes('private-test-secret'),false);
  assert.equal(readFileSync(join(f.folder,'studio.sqlite')).includes('private-test-secret'),false);
  const restored = f.reopen();
  assert.throws(()=>restored.queue('sports',meta('tennis'),source('tennis')),/already/);
  assert.throws(()=>restored.queue('sports',meta('cricket'),source('bad')),/category/);
  assert.equal(restored.snapshot().jobs.length,3);
});

test('switching an account holds posts and an uncertain upload cannot be replayed',async t=>{
  let calls=0;
  const {studio:s} = fixture(t,async ()=>{calls++;throw new Error('Lost reply');});
  const profile='sports';
  await connect(s,profile,'youtube','old');
  const jobId=s.queue(profile,meta('basketball'),source('test')).jobs[0].id;
  const assign = youtube=>s.command({profile,jobId,action:'assign',targets:{youtube}});
  assign('old');
  s.command({profile,action:'start',interval:30});
  await connect(s,profile,'youtube','new');
  assert.equal(s.snapshot().jobs[0].status,'held');
  assert.throws(()=>assign('old'),/destination/);
  await s.tick();
  assert.equal(calls,0);
  assign('new');
  s.command({profile,action:'start',interval:30});
  await s.tick();
  await s.tick();
  assert.equal(calls,1);
  assert.equal(s.snapshot().jobs[0].status,'review');
  assert.throws(()=>assign('new'),/held/);
});

test('provider adapters verify identities and publish via official APIs using simulated replies',async()=>{
  const calls=[];
  const provider=socialProviders(settings,async(url,options)=>{
    calls.push(String(url));
    if(url.includes('/channels?')) return Response.json({items:[{id:'yt1',snippet:{title:'Sport'}}]});
    if(url.includes('/token')) return Response.json({access_token:'mock'});
    if(url.includes('/upload/youtube')) {
      assert.ok(options.body.includes('"privacyStatus":"public"'));
      return Response.json({id:'yt-post'});
    }
    if(url.includes('/me?')) return Response.json({user_id:'123',username:'test'});
    if(url.endsWith('/media')) return Response.json({id:'321'});
    if(url.includes('fields=status_code')) return Response.json({status_code:'FINISHED'});
    if(url.endsWith('/media_publish')) return Response.json({id:'ig-post'});
    throw Error('Unexpected request');
  });
  const post = (platform,id) => provider.publish(platform,{id,token:'mock'},meta('tennis'),source('a'),
    'https://example.org/delivery/example',new AbortController().signal);
  assert.equal(await post('youtube','yt1'),'yt-post');
  assert.equal(await post('instagram','123'),'ig-post');
  await assert.rejects(post('youtube','wrong'),/changed/);
  assert.equal(calls.filter(url=>url.includes('/upload/youtube')).length,1);
});

test('subtitle timestamps and styling characters are safe for SRT',()=>{
  assert.match(subtitlesFor([{start:1.2,end:2.345,text:'Go!'}]),/00:00:01,200 --> 00:00:02,345\nGo!/);
  assert.equal(subtitlesFor([{start:3,end:1,text:'skip'}]),'');
});
test('unattended library survives restart, posts to six verified destinations and skips repeats',async t=>{
  const channel='UC'+'a'.repeat(22);
  const pairs=[['sports','football'],['motivation','motivation'],['gaming','gaming']];
  const entries=pairs.map(([,topic],i)=>{
    const video='testSource'+i;
    return {video,topic,channel,credit:'Studio test',authorized:true,kids:false,
      sha256:createHash('sha256').update(source(video)).digest('hex'),expires:'2099-01-01'};
  });
  const download=async(url,limit,signal,headers)=>{
    if(url.hostname==='www.googleapis.com'){
      assert.equal(headers['X-Goog-Api-Key'],'fixture');
      return Buffer.from(JSON.stringify({items:url.searchParams.get('id').split(',').map(id=>({id,
        snippet:{title:'Highlight '+id,channelId:channel},status:{privacyStatus:'public',uploadStatus:'processed'}}))}));
    }
    assert.equal(headers,undefined);
    return url.pathname==='/approved.json'?Buffer.from(JSON.stringify(entries)):source(url.pathname.slice(1,-4));
  };
  const library=createLibrary({WAYPOINT_LIBRARY_URL:'https://media.example.org/',YOUTUBE_API_KEY:'fixture'},
    download,async bytes=>bytes);
  const posts=[];
  const f=fixture(t,async(k,a,j)=>{posts.push(a.id);assert.equal(a.id,j.profile+k);return a.id;},library);
  let studio=f.studio;
  for(const [profile] of pairs){
    const targets={};
    for(const platform of ['youtube','instagram']){
      targets[platform]=profile+platform;
      await connect(studio,profile,platform,targets[platform]);
    }
    studio.command({action:'automate',profile,targets,duration:20,interval:60});
  }
  await studio.tick();
  studio=f.reopen();
  for(let i=0;i<6;i++)await studio.tick();
  assert.equal(new Set(posts).size,6);
  assert.equal(posts.length,6);
  assert.equal(studio.snapshot().jobs.filter(j=>j.status==='published').length,3);
  assert.equal(await library.next(['gaming'],studio.snapshot().jobs,{},new AbortController().signal),undefined);
  entries[2].authorized=false;
  assert.equal(await library.next(['gaming'],[],{},new AbortController().signal),undefined);
  entries[0].sha256='0'.repeat(64);
  await assert.rejects(library.next(['football'],[],{},new AbortController().signal),/integrity/);
});

test('revoking the library approval after rendering prevents upload',async t=>{
  let count=0;
  const f=fixture(t,async()=>{count++;return 'wrong';},{ready:()=>true,
    next:async()=>({meta:meta('gaming'),video:source('hold'),approval:{video:'testSource0'}}),
    valid:async()=>false});
  const studio=f.studio;
  await connect(studio,'gaming','youtube','channel');
  studio.command({profile:'gaming',action:'automate',duration:20,interval:15,targets:{youtube:'channel'}});
  await studio.tick();
  await studio.tick();
  assert.equal(count,0);
  assert.equal(studio.snapshot().profiles.gaming.running,false);
  assert.equal(studio.snapshot().jobs[0].status,'review');
});

test('playlist watch finds new originals and rechecks membership before upload',async()=>{
  const rule={playlist:'PLabcdefghijklm',channel:'UC'+'c'.repeat(22),authorized:true,topic:'tennis',
    kids:false,credit:'Test',expires:'2099-01-01'};
  const ids=['testSource0','testSource1','testSource2'];
  const download=async url=>{
    if(url.pathname.endsWith('approved.json')) return Buffer.from(JSON.stringify([rule]));
    if(url.pathname.endsWith('playlistItems')) return Buffer.from(JSON.stringify({items:ids.map(videoId=>({contentDetails:{videoId}}))}));
    if(url.pathname.endsWith('/videos')) return Buffer.from(JSON.stringify({items:ids.map((id,i)=>({
      id,snippet:{channelId:i===0?'wrong':rule.channel,title:'Tennis'},status:{privacyStatus:'public',uploadStatus:'processed'}
    }))}));
    assert.notEqual(url.pathname,'/testSource0.mp4');
    return url.pathname==='/testSource1.mp4'?null:source('test');
  };
  const lib=createLibrary({WAYPOINT_LIBRARY_URL:'https://media.example.org/',YOUTUBE_API_KEY:'fixture'},download,async b=>b);
  const signal=new AbortController().signal;
  const clip=await lib.next(['tennis'],[],{},signal);
  assert.equal(clip.approval.video,'testSource2');
  assert.equal(await lib.valid(clip.approval,signal),true);
  ids.pop();
  assert.equal(await lib.valid(clip.approval,signal),false);
});

test('phone review keeps a new clip held until the owner explicitly assigns it',async t=>{
  let count=0;
  const {studio}=fixture(t,async()=>{count++;return 'sent';},{
    ready:()=>true,valid:async()=>true,
    next:async()=>({meta:meta('tennis'),video:source('test'),approval:{video:'testSource0'}})
  });
  await connect(studio,'sports','youtube','yt');
  const target={profile:'sports',targets:{youtube:'yt'}};
  studio.command({...target,action:'automate',interval:60,duration:10,review:true});
  await studio.tick();
  await studio.tick();
  const [job]=studio.snapshot().jobs;
  assert.equal(job.status,'held');
  assert.equal(count,0);
  studio.command({...target,action:'assign',jobId:job.id});
  await studio.tick();
  assert.equal(count,1);
});

test('starter requires audience and rights before assignment',async t=>{
  const {studio}=fixture(t,async()=>assert.fail(),{
    ready:()=>false,sample:async()=>({meta:meta('gaming'),video:source('sample')})
  });
  await connect(studio,'gaming','instagram','ig');
  const [job]=(await studio.starter('gaming')).jobs;
  assert.equal(job.needsReview,true);
  const input={profile:'gaming',jobId:job.id,targets:{instagram:'ig'},action:'assign'};
  assert.throws(()=>studio.command(input),/rights/);
  assert.equal(studio.command({...input,rights:true,kids:true}).jobs[0].status,'queued');
});

test('Content Rewards validates campaign, platform, time and payment separately',async t=>{
  const f=fixture(t,async()=>assert.fail());
  const s=f.studio;
  const [job]=s.queue('sports',meta('football'),source('reward')).jobs;
  const base={profile:'sports',jobId:job.id,platform:'YouTube'};
  const step=(action,data)=>s.reward({...base,action,...data},async url=>{
    assert.equal(url,'https://contentrewards.com/c/campaigns/00000000-0000-0000-0000-000000000001');
    return new Response('<h1>Test</h1> Accepting clips Launched today');
  });
  await assert.rejects(step('link',{url:'https://example.org'}),/campaign link/);
  assert.equal((await step('preview',{url:'https://contentrewards.com/c/campaigns/00000000-0000-0000-0000-000000000001'})).title,'Test');
  assert.deepEqual(s.snapshot().rewards,[]);
  const result=await step('link',{url:'https://contentrewards.com/c/campaigns/00000000-0000-0000-0000-000000000001?ref=test'});
  assert.equal(result.rewards[0].info.status,'accepting');
  const time=m=>new Date(Date.UTC(2025,1,1,0,m)).toISOString();
  const post={publishedAt:time(0),url:'https://youtu.be/abcdefghijk'};
  await assert.rejects(step('published',post),/account/);
  await assert.rejects(step('published',{...post,confirmed:true,url:'https://instagram.com/reel/abc/'}),/YouTube/);
  await step('published',{...post,confirmed:true});
  await assert.rejects(step('pending',{submittedAt:time(30),evidence:'receipt'}),/30 minutes/);
  await step('pending',{submittedAt:time(29),evidence:'receipt'});
  await assert.rejects(step('paid',{cents:200,evidence:'payment'}),/status/);
  await step('approved',{evidence:'approval'});
  await step('paid',{cents:200,evidence:'payment'});
  assert.equal(f.reopen().snapshot().rewards[0].cents,200);
});
