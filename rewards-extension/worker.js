chrome.runtime.onMessage.addListener((job,sender,reply)=>{
  if(sender.tab?.url!=='http://127.0.0.1:8747/'&&sender.url!=='http://127.0.0.1:8747/')return;
  if(sender.frameId!==0||!/^https:\/\/contentrewards\.com\/c\/campaigns\/[\da-f-]{36}$/.test(job.campaign))return;
  (async()=>{
    const tab=await chrome.tabs.create({url:job.campaign,active:true});
    for(let n=0;n<20;n++){
      await new Promise(r=>setTimeout(r,500));
      const ready=await chrome.tabs.sendMessage(tab.id,{probe:true}).catch(()=>false);
      if(ready!==true)continue;
      const ok=await chrome.tabs.sendMessage(tab.id,job);
      if(ok)await chrome.tabs.remove(tab.id).catch(()=>{});
      return ok===true;
    }
    return false;
  })().then(reply,()=>reply(false));
  return true;
});
