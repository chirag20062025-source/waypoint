import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import {campaignBrowser} from './campaign-browser.mjs';
import { createApp } from './server.mjs';

const home=fileURLToPath(new URL('../Waypoint-Local/',import.meta.url));
const data=join(home,'private');
const engine=join(home,'engine');
const tools=join(home,'tools');
const host='127.0.0.1:8747';
const url='http://'+host;
for(const path of [data,join(home,'profiles')]) mkdirSync(path,{recursive:true});
const hex=()=>randomBytes(32).toString('hex');
const digest=value=>createHash('sha256').update(value).digest();
function secret(file){
  const path=join(data,file);
  if(!existsSync(path)) writeFileSync(path,hex(),{mode:0o600,flag:'wx'});
  const key=readFileSync(path,'utf8').trim();
  if(!/^[a-f0-9]{64}$/.test(key))throw Error('Invalid local configuration in '+file);
  return key;
}
const owner=secret('owner.key');
const marker=digest('Waypoint local instance '+owner).toString('hex');
const chrome=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean)
    .flatMap(dir=>['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe'].map(bin=>join(dir,bin))).find(x=>existsSync(x));
function open(){
  const pass=hex();
  writeFileSync(join(data,'launch.json'),JSON.stringify({hash:digest(pass).toString('hex'),expires:Date.now()+90000}));
  const browser=spawn(chrome,['--new-tab',url+'/#local='+pass],{stdio:'ignore',detached:true});
  browser.unref();
}
if (process.argv.includes('--stop')||process.argv.includes('--open')||process.argv.includes('--check')){
  const response=await fetch(url+'/local-instance',{redirect:'error',signal:AbortSignal.timeout(3000)});
  if(!response.ok || (await response.text())!==marker)throw Error('Waypoint is not running on port 8747.');
  if(process.argv.includes('--stop'))writeFileSync(join(data,'stop.json'),JSON.stringify({expires:Date.now()+5000}));
  else if(process.argv.includes('--open'))open();
} else {
  if(!chrome)throw Error('Install Chrome or Edge to open a browser session.');
  process.env.PATH=tools+';'+process.env.PATH;
  process.env.WAYPOINT_STUDIO_DIR=data;
  process.env.WAYPOINT_STUDIO_KEY=secret('studio.key');
  process.env.CHROME_PROFILE_PARENT=join(home,'profiles');
  process.env.WAYPOINT_LOCAL_ENGINE=engine;
  process.env.WAYPOINT_BUNDLED_QWEN=existsSync(join(engine,'model.gguf'))&&existsSync(join(engine,'llama-server.exe'))?'1':'0';
  delete process.env.WAYPOINT_BROWSER_KEY;
  delete process.env.WAYPOINT_PUBLIC_URL;
  process.env.WAYPOINT_LOCAL_STUDIO='1';
  process.env.WAYPOINT_INBOX=join(home,'Inbox');
  for(const topic of ['football','basketball','american','tennis','motivation','gaming'])
    mkdirSync(join(process.env.WAYPOINT_INBOX,topic),{recursive:true});
  const file=join(data,'youtube-client.json');
  if(existsSync(file)){
    const {installed}=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
    if(installed?.client_id&&installed.client_secret){
      process.env.YOUTUBE_CLIENT_ID=installed.client_id;
      process.env.YOUTUBE_CLIENT_SECRET=installed.client_secret;
    }
  }
  const localAccess={host,marker,rewards:campaignBrowser(chrome,join(data,'rewards-browser')),approve(code){
    const path=join(data,'pair.json');
    try{
      const approval=JSON.parse(readFileSync(path,'utf8'));
      if(approval.code!==code||!(approval.expires>Date.now()))return false;
      writeFileSync(path,'{}');
      return true;
    }catch{return false;}
  },consume(header){
    const pass=header?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if(!pass)return false;
    try {
      const file=join(data,'launch.json');
      const ticket=JSON.parse(readFileSync(file,'utf8'));
      if(!(Date.now()<ticket.expires)||!timingSafeEqual(digest(pass),Buffer.from(ticket.hash,'hex')))return false;
      writeFileSync(file,'{}');
      return true;
    }catch{return false;}
  }};
  const app=createApp({ownerToken:owner,executable:chrome,limit:1,userPublicHosts:true,localAccess});
  const stop=join(data,'stop.json');
  writeFileSync(stop,'{}');
  const timer=setInterval(()=>{
    try{
      if(JSON.parse(readFileSync(stop,'utf8')).expires>Date.now()){
        clearInterval(timer);
        app.close();
      }
    }catch{}
  },1000).unref();
  app.on('error',e=>{console.error('Local startup failed:',e.code);process.exitCode=1;});
  app.listen(8747,'127.0.0.1',()=>console.log('Waypoint ready at '+url));
}
