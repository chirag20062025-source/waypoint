import {writeFile,rename,readdir,lstat,readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {renderHighlight} from './clips.mjs';
import {campaignUrl} from './rewards.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=message=>{throw Object.assign(Error(message),{library:true});};
export async function admit(root,meta,bytes,profile){
  const {topic,title,description,kids,expires}=meta;
  if(!['football','basketball','american','tennis','motivation','gaming'].includes(topic)||
    meta.profile!==(['motivation','gaming'].includes(topic)?topic:'sports')||
    bytes.toString('ascii',4,8)!=='ftyp'||!meta.authorized||typeof kids!=='boolean'||!(Date.parse(expires)>Date.now())||
    !title?.trim()||title.length>95||!description?.trim()||description.length>900||/[<>]/.test(title)||
    /\b(cricket|ipl|wicket|t20|batsman)\b/i.test(title+' '+description))fail('Check MP4, topic, title, rights, credits and permission expiry.');
  const campaigns={},targets={};
  for(const platform of ['youtube','instagram']){
    const account=profile.accounts[platform];
    if(!account?.enabled)continue;
    if(meta.targets?.[platform]!==account.id)fail('Destination changed.');
    targets[platform]=account.id;
    if(meta.accepted===true)campaigns[platform]={accountId:account.id,url:campaignUrl(meta.url),accepted:true,preapproval:false};
  }
  if(!Object.keys(targets).length||Object.keys(targets).length!==Object.keys(meta.targets).length)fail('Verify enabled accounts first.');
  const sha256=hash(bytes),dir=join(root,topic),path=join(dir,sha256+'.mp4');
  if(!(await lstat(dir)).isDirectory())fail('Invalid inbox.');
  const record={topic,title,description,kids,expires,authorized:true,sha256,campaigns,targets};
  await writeFile(path,bytes,{flag:'wx'});
  await writeFile(path+'.tmp',JSON.stringify(record),{flag:'wx'});
  await rename(path+'.tmp',path+'.json');
}

export function inbox(root,env,render=renderHighlight){
  async function load(topic,file,signal){
    if(!/^[a-z0-9][a-z0-9 _.-]{0,100}\.mp4$/i.test(file)||!['football','basketball','american','tennis','gaming','motivation'].includes(topic))fail('Invalid file or topic.');
    const dir=join(root,topic), path=join(dir,file);
    if(!(await lstat(dir)).isDirectory())fail('Use a regular folder.');
    const stat=await lstat(path);
    if(!stat.isFile()||stat.size>128*1024*1024)fail('Use a regular MP4 up to 128 MiB.');
    const meta=path+'.json';
    const info=await lstat(meta).catch(()=>null);
    if(!info)return null;
    if(!info.isFile()||info.size>8192)fail('Invalid permission record.');
    const raw=await readFile(meta,{signal});
    const data=JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));
    if(data.authorized!==true||typeof data.kids!=='boolean'||!(Date.parse(data.expires)>Date.now()))return null;
    if(!data.title?.trim()||!data.description?.trim())fail('Add title and credits.');
    const bytes=await readFile(path,{signal});
    const source=hash(bytes);
    if(data.sha256!==source)fail('Approved original changed. Review the MP4 again.');
    const campaigns={};
    for(const [platform,rule] of Object.entries(data.campaigns||{})){
      if(!['youtube','instagram'].includes(platform)||!rule.accountId||rule.accepted!==true||rule.preapproval!==false)
        fail('Check account and campaign permission. Draft approval campaigns require manual review.');
      campaigns[platform]={campaign:campaignUrl(rule.url),accountId:rule.accountId};
    }
    return {bytes,approval:{local:true,topic,file,source,permission:hash(raw),campaigns,targets:data.targets},
      meta:{topic,title:data.title,description:data.description,kids:data.kids,rights:true,source}};
  }
  return {
    async next(topics,jobs,config,signal){
      for(const topic of topics){
        const dir=join(root,topic);
        await mkdir(dir,{recursive:true});
        for(const file of (await readdir(dir)).filter(f=>/\.mp4$/i.test(f)).sort()){
          if(jobs.some(j=>j.approval?.local&&j.approval.topic===topic&&j.approval.file===file))continue;
          const item=await load(topic,file,signal);
          if(!item||jobs.some(j=>j.source===item.meta.source))continue;
          if(item.approval.targets&&JSON.stringify(item.approval.targets)!==JSON.stringify(config.targets))fail('Check the approved destinations.');
          const rules=Object.entries(item.approval.campaigns);
          if(rules.length&&(rules.length!==Object.keys(config.targets).length||rules.some(([k,v])=>config.targets[k]!==v.accountId)))
            fail('Enabled accounts do not match this campaign permission.');
          return {approval:item.approval,meta:item.meta,video:await render(item.bytes,config.duration,signal,config.captions?env.GROQ_API_KEY:null)};
        }
      }
      return null;
    },
    async valid(a,signal){
      const item=await load(a.topic,a.file,signal);
      return item?.approval.permission===a.permission && item?.approval.source===a.source;
    }
  };
}
