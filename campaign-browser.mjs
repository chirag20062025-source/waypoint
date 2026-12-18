import {campaignUrl,clipUrl,readPublicCampaign} from './rewards.mjs';

export function campaignBrowser(executablePath,dir){
  let context,opening,client,last=0,task;
  const online=()=>Date.now()-last<15000;
  async function start(){
    if(context)return context;
    if(!opening)opening=(async()=>{
      const {chromium}=await import('playwright-core');
      const instance=await chromium.launchPersistentContext(dir,{executablePath,headless:false,
        chromiumSandbox:true,timeout:25000,acceptDownloads:false,viewport:null});
      context=instance;
      instance.on('close',()=>{if(context===instance)context=null;});
      return instance;
    })().finally(()=>{opening=null;});
    return opening;
  }
  return {
    bridge(tab,input){
      if(!/^[a-f0-9]{48}$/.test(tab))return {};
      if(input.kind==='done'){
        if(task?.client===tab&&task.id===input.id&&task.sent)task.finish(input.success===true);
      }else if(input.kind==='poll'){
        if(online()&&tab!==client)return {};
        client=tab;last=Date.now();
        if(task&&!task.sent&&task.client===tab&&Date.now()<task.until){
          task.sent=true;
          const {id,url,campaign,until}=task;
          return {id,url,campaign,until};
        }
      }
      return {};
    },
    async login(){
      const browser=await start();
      const page=await browser.newPage();
      await page.goto('https://contentrewards.com/',{waitUntil:'domcontentloaded',timeout:20000});
      await page.bringToFront();
    },
    async check(url){
      if(!context&&!online())throw Error('Open Content Rewards first.');
      const info=await readPublicCampaign(url);
      if(info.status!=='accepting'||info.budgetRemaining===0)throw Error('Campaign unavailable.');
      return info;
    },
    async submit(entry,signal){
      if(online()){
        signal.throwIfAborted();
        return new Promise((resolve,reject)=>{
          const abort=()=>finish(false);
          const finish=ok=>{
            signal.removeEventListener('abort',abort);
            task=null;
            if(ok)resolve();else reject(Error('Review the campaign form.'));
          };
          task={id:crypto.randomUUID(),client,finish,url:clipUrl(entry.url,entry.platform),campaign:campaignUrl(entry.campaign),
            until:Math.min(entry.publishedAt+29*60000,Date.now()+55000)};
          signal.addEventListener('abort',abort,{once:true});
        });
      }
      if(!context)throw Error('Sign in first.');
      const page=await context.newPage();
      const close=()=>{page.close().catch(()=>{});};
      signal.addEventListener('abort',close,{once:true});
      try{
        signal.throwIfAborted();
        await page.goto(campaignUrl(entry.campaign),{waitUntil:'domcontentloaded',timeout:20000});
        await fillSubmission(page,entry,signal);
        await page.close().catch(()=>{});
      }finally{signal.removeEventListener('abort',close);}
    },
    close(){context?.close().catch(()=>{});}
  };
}

export async function fillSubmission(page,entry,signal){
  const url=clipUrl(entry.url,entry.platform);
  const check=async()=>{
    signal.throwIfAborted();
    if(campaignUrl(page.url())!==entry.campaign||!(Date.now()-entry.publishedAt<29*60000)||
      await page.locator('input[type=password]:visible,iframe[title*="captcha" i]:visible').count())throw Error('Manual review required.');
  };
  page.setDefaultTimeout(10000);
  await check();
  const button={name:/^submit clip$/i};
  await page.getByRole('button',button).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('textbox',{name:/submit video link/i}).fill(url);
  await check();
  const consent=dialog.getByRole('checkbox',{name:/^i[’']ve read the requirements and accept that non-compliant submissions may be auto-rejected\.?$/i});
  await consent.check();
  if(await dialog.getByRole('textbox',{name:/submit video link/i}).inputValue()!==url)throw Error('Post changed.');
  await check();
  const success=page.getByText(/^(?:clip submitted|submission received|video submitted)(?: successfully)?[.!]?$/i);
  if(await success.count()) throw Error('Ambiguous response.');
  await dialog.getByRole('button',button).click();
  await success.waitFor({state:'visible',timeout:15000});
}
