if(location.origin==='http://127.0.0.1:8747'&&location.pathname==='/'){
  const button=document.getElementById('extension-login');
  if(button){
    button.hidden=false;
    let busy=false, timer;
    button.addEventListener('click',e=>{
      if(!e.isTrusted)return;
      if(timer){clearInterval(timer);timer=null;button.textContent='Enable Chrome helper';return;}
      button.textContent='Disconnect Chrome helper';
      window.open('https://contentrewards.com/','_blank','noopener');
      const notify=(kind='poll',id='',success=false)=>document.dispatchEvent(new CustomEvent('waypoint-helper',{detail:JSON.stringify({kind,id,success})}));
      document.addEventListener('waypoint-job',async event=>{
        if(!timer||busy)return;
        busy=true;
        const job=JSON.parse(event.detail);
        try{
          const result=await chrome.runtime.sendMessage(job);
          notify('done',job.id,result===true);
        }catch{notify('done',job.id,false);}
        finally{busy=false;}
      },{signal:undefined});
      timer=setInterval(()=>{if(!busy)notify();},4000);
      notify();
    });
  }
}
