import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {admit} from '../inbox.mjs';
import {createStudio} from '../studio.mjs';
import {socialProviders} from '../social.mjs';
import {createLibrary} from '../library.mjs';
const campaign='https://contentrewards.com/c/campaigns/00000000-0000-0000-0000-000000000001';
const settings={WAYPOINT_LOCAL_STUDIO:'1',YOUTUBE_CLIENT_ID:'id',YOUTUBE_CLIENT_SECRET:'secret'};
test('local OAuth callback and direct Instagram bytes never expose a media URL',async()=>{
  const calls=[];
  const replies=[{id:'123456',username:'fixture'},{id:'123456',username:'fixture'},{id:'7654321'},{success:true},{status_code:'FINISHED'},{id:'181'},{permalink:'https://www.instagram.com/reel/test/'}];
  const s=socialProviders(settings,async (url,opts)=>{calls.push({url,opts});return Response.json(replies.shift());});
  assert.equal(new URL(s.begin('youtube','state').url).searchParams.get('redirect_uri'),'http://127.0.0.1:8747/oauth/youtube');
  const account=await s.connect('instagram',{id:'123456',token:'dummy'},'local');
  const bytes=Buffer.from('test');
  const result=await s.publish('instagram',account,{title:'clip',description:'credit'},bytes);
  assert.equal(result.id,'181');
  assert.equal(calls[2].opts.body.get('video_url'),null);
  assert.equal(calls[2].opts.body.get('upload_type'),'resumable');
  assert.equal(calls[3].opts.body,bytes);
  assert.equal(new URL(calls[3].url).hostname,'rupload.facebook.com');
});
for(const mode of ['success','uncertain','changed'])test('local inbox to three profiles and campaign forms · '+mode,async t=>{
  const dir=await mkdtemp(join(tmpdir(),'waypoint-local-'));
  const env={...settings,WAYPOINT_STUDIO_KEY:'x'.repeat(40),WAYPOINT_STUDIO_DIR:dir,WAYPOINT_INBOX:dir};
  const posts=[],applications=[];
  const providers={available:()=>true,begin:()=>({}),connect:async(k,id)=>({id,name:id,token:'dummy'}),
    publish:async(k,account,job,bytes)=>{
      assert.equal(account.id,job.profile+k);
      posts.push(account.id);
      const id=String(posts.length).padStart(11,'0');
      return {id,url:k==='youtube'?'https://youtu.be/'+id:'https://instagram.com/reel/'+id+'/'};
    }};
  const browser={check:async()=>({status:'accepting'}),submit:async entry=>{
    applications.push(entry.url);if(mode==='uncertain')throw Error('timeout');
  }};
  const library=createLibrary(env,undefined,async bytes=>Buffer.concat([bytes,Buffer.from('render')]));
  const studio=createStudio(env,providers,library,browser);
  t.after(async()=>{studio.close();await rm(dir,{recursive:true,force:true});});
  for(const [profile,topic] of [['sports','tennis'],['gaming','gaming'],['motivation','motivation']]){
    await mkdir(join(dir,topic),{recursive:true});
    const targets={};
    for(const platform of ['youtube','instagram']){
      const cmd=action=>({profile,platform,action});
      const {token}=studio.command(cmd('connect'));
      const accountId=targets[platform]=profile+platform;
      await studio.callback(platform,token,accountId);
      studio.command({...cmd('confirm'),token,accountId});
      studio.command({...cmd('enable'),enabled:true});
    }
    const bytes=Buffer.from('0000ftyp'+topic);
    await admit(dir,{topic,profile,title:'Test',description:'Authorized',kids:false,expires:new Date(Date.now()+60000).toISOString(),authorized:true,accepted:true,url:campaign,targets},bytes,studio.snapshot().profiles[profile]);
    studio.command({action:'automate',profile,targets,duration:10,interval:20,review:false});
    await studio.tick();
    const [job]=studio.snapshot().jobs;
    assert.equal(job.status,'queued');
    if(mode==='changed')await writeFile(join(dir,topic,job.approval.file),'changed');
    await studio.tick();
    assert.equal(studio.snapshot().jobs[0].status,mode==='success'?'published':mode==='uncertain'?'held':'review');
  }
  await studio.tick();
  assert.equal(posts.length,mode==='success'?6:mode==='uncertain'?3:0);
  assert.equal(applications.length,posts.length);
  assert.ok(studio.snapshot().rewards.every(x=>x.status===(mode==='success'?'pending':'published')));
});

test('Chrome helper only hands off one job to its signed-in tab and never retries on lost receipt',async()=>{
  const {campaignBrowser}=await import('../campaign-browser.mjs');
  const browser=campaignBrowser();
  const tab='a'.repeat(48), other='b'.repeat(48);
  const entry={platform:'YouTube',url:'https://youtu.be/abcdefghijk',campaign,publishedAt:Date.now()};
  const poll={kind:'poll'};
  browser.bridge(tab,poll);
  const result=browser.submit(entry,AbortSignal.timeout(3000));
  assert.deepEqual(browser.bridge(other,poll),{});
  const job=browser.bridge(tab,poll);
  assert.equal(job.url,'https://www.youtube.com/shorts/abcdefghijk');
  assert.deepEqual(browser.bridge(tab,poll),{});
  browser.bridge(tab,{kind:'done',success:true,id:job.id});
  await result;
  const controller=new AbortController();
  const failure=browser.submit(entry,controller.signal);
  controller.abort();
  await assert.rejects(failure);
  assert.deepEqual(browser.bridge(tab,poll),{});
});
