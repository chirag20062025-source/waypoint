async function submitApproved(job){
  if(!/^https:\/\/(?:www\.youtube\.com\/shorts\/[\w-]{11}|www\.instagram\.com\/reel\/[\w-]+\/)$/.test(job.url))return false;
  const visible=node=>node.getClientRects().length>0;
  const unique=(root,selector,match)=>{
    const nodes=[...root.querySelectorAll(selector)].filter(x=>visible(x)&&match(x));
    return nodes.length===1?nodes[0]:null;
  };
  const check=()=>{
    if(location.href.split(/[?#]/)[0].replace(/\/$/,'')!==job.campaign||!(Date.now()<job.until)||
       [...document.querySelectorAll('input[type=password],iframe[title*="captcha" i]')].some(visible))throw Error();
  };
  async function wait(get){
    for(let n=0;n<40;n++){
      check();const item=get();if(item)return item;
      await new Promise(r=>setTimeout(r,250));
    }
    throw Error();
  }
  const button=root=>unique(root,'button',x=>/^submit clip$/i.test(x.innerText.trim())&&!x.disabled&&x.getAttribute('aria-disabled')!=='true');
  (await wait(()=>button(document))).click();
  const dialog=await wait(()=>unique(document,'[role=dialog],dialog',x=>/submit video link/i.test(x.innerText)));
  const field=unique(dialog,'textarea,input[type=text],input[type=url]',x=>!x.value);
  if(!field)return false;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,job.url);
  field.dispatchEvent(new Event('input',{bubbles:true}));
  const consent=await wait(()=>unique(dialog,'label',x=>/^i[’']ve read the requirements and accept that non-compliant submissions may be auto-rejected\.?$/i.test(x.innerText.trim())));
  const box=consent.control||consent.querySelector('input[type=checkbox],[role=checkbox]');
  if(!box||box.getAttribute('role')!=='checkbox'&&box.type!=='checkbox')return false;
  if(!box.checked&&box.getAttribute('aria-checked')!=='true')box.click();
  const send=await wait(()=>button(dialog));
  const success=()=>document.body.innerText.split('\n').some(x=>/^(clip submitted|submission received|video submitted)( successfully)?[.!]?$/i.test(x.trim()));
  if(field.value!==job.url||!field.isConnected||success()||(!box.checked&&box.getAttribute('aria-checked')!=='true'))return false;
  check();send.click();
  return await wait(success);
}
chrome.runtime.onMessage.addListener((job,sender,reply)=>{
  if(sender.id!==chrome.runtime.id)return;
  if(job.probe){reply(true);return;}
  submitApproved(job).then(reply,()=>reply(false));return true;
});
