'use strict';
function renderRewards(snapshot,profile,jobs,submit){
  const clip=byId('reward-clip'), platform=byId('reward-platform'), controls=byId('reward-controls');
  const msg=byId('reward-message');
  const selected=clip.value;
  const records=snapshot.rewards.filter(x=>x.profile===profile);
  const choices=new Map([...jobs.map(j=>[j.id,j.title]),...records.map(r=>[r.jobId,r.title])]);
  clip.replaceChildren(...Array.from(choices,([id,title])=>new Option(title,id)));
  if(choices.has(selected))clip.value=selected;
  byId('reward-total').textContent='Recorded payouts for this profile · $'+(records.reduce((sum,r)=>sum+(r.cents||0),0)/100).toFixed(2)+' USD · manually tracked';
  function render(){
    controls.replaceChildren();
    msg.textContent='';
    const data={profile,jobId:clip.value,platform:platform.value};
    const entry=records.find(x=>x.platform===data.platform&&x.jobId===data.jobId);
    const url=byId('reward-url'), preview=byId('reward-preview'), info=byId('reward-info');
    const scope=JSON.stringify(data);
    if(url.dataset.scope!==scope){
      url.dataset.scope=scope;
      url.value=entry?.campaign||'';
      info.textContent='';
    }
    url.oninput=()=>{info.textContent='';};
    preview.onclick=async()=>{
      const value=url.value;
      preview.disabled=true;
      info.textContent='Checking the public campaign page…';
      try{
        const result=await api('/api/studio/rewards','POST',{...data,action:'preview',url:value});
        if(url.dataset.scope!==scope||value!==url.value)return;
        const budget=result.budgetRemaining==null?'Check remaining budget on the campaign page.':'Estimated remaining budget $'+result.budgetRemaining.toFixed(2);
        info.textContent=[result.title||'Campaign',result.status,budget,'Verify eligibility and required footage in the brief.'].join(' · ');
      }catch(error){if(url.dataset.scope===scope&&value===url.value)info.textContent=error.message;}
      finally{preview.disabled=false;}
    };
    function add(tag,text){
      const el=document.createElement(tag);el.textContent=text;controls.append(el);return el;
    }
    function field(label,type='text'){
      const root=add('label',label);
      const input=document.createElement('input');input.type=type;input.maxLength=500;root.append(input);
      return input;
    }
    function button(text,action,read){
      const b=add('button',text);b.type='button';
      b.onclick=async()=>{
        b.disabled=true;msg.textContent='Checking…';
        try{await submit({...data,action,...read()});}
        catch(error){msg.textContent=error.message;}
        finally{b.disabled=false;}
      };
    }
    if(!data.jobId){add('p','Prepare a draft first.');return;}
    if(entry){
      const a=add('a',entry.info.title||'Open campaign');
      a.href=entry.campaign;a.rel='noopener noreferrer';a.target='_blank';
      add('strong','Campaign · '+entry.info.status+' / Your record · '+entry.status);
      add('small','Public status checked '+new Date(entry.info.checkedAt).toLocaleString()+'. Confirm current budget and requirements on the official page.');
    }
    if(entry?.attention)add('strong',entry.attention);
    if(entry?.status==='submitting'){add('p','Submitting. Refresh to check confirmation.');return;}
    if(!entry||entry.status==='draft'){
      button('Link campaign to selected clip','link',()=>({url:url.value}));
      if(!entry)return;
      add('p','Verify your posting account on Content Rewards. Check the campaign brief, allowed assets, audience, disclosures and any required draft approval before posting.');
      const check=field('I confirmed these requirements ','checkbox');
      const link=field('Public '+data.platform+' post URL','url');
      const receipt=jobs.find(x=>x.id===data.jobId)?.sent?.youtube;
      if(receipt&&data.platform==='YouTube')link.value='https://www.youtube.com/shorts/'+receipt.id;
      const time=field('Actual publication time (local)','datetime-local');
      time.step=1;
      button('Record published post','published',()=>({confirmed:check.checked,url:link.value,publishedAt:new Date(time.value).toISOString()}));
      return;
    }
    add('p',entry.url);
    if(entry.status==='paid'||entry.status==='rejected')return;
    if(entry.status==='published'){
      const deadline=entry.publishedAt+1800000;
      add('strong','Submission deadline · '+new Date(deadline).toLocaleString());
      add('p',Date.now()>=deadline?'Window elapsed. Only record a submission already confirmed on time.':'Copy your link and use Submit clip on the campaign page before the deadline.');
      const copy=add('button','Copy post link');copy.type='button';
      copy.onclick=async()=>{try{await navigator.clipboard.writeText(entry.url);msg.textContent='Copied.';}catch{msg.textContent='Copy the link shown above.';}};
      const time=field('Confirmed submission time (local)','datetime-local');time.step=1;
      const evidence=field('Submission reference');
      button('Record confirmed submission','pending',()=>({evidence:evidence.value,submittedAt:new Date(time.value).toISOString()}));
    }else{
      const evidence=field('Dashboard reference (no credentials)');
      if(entry.status==='pending'){
        for(const action of ['approved','rejected'])button('Record as '+action,action,()=>({evidence:evidence.value}));
      }else{
        const amount=field('Payment received (USD)','number');amount.step='0.01';
        button('Record received payment','paid',()=>({evidence:evidence.value,cents:Math.round(Number(amount.value)*100)}));
      }
    }
  }
  clip.onchange=platform.onchange=render;
  render();
}
