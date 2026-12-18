'use strict';
const $=id=>document.getElementById(id);
const bridge=window.chrome.webview;
const host=(op,more={})=>bridge.postMessage({op,...more});
function read(key,initial){try{return JSON.parse(localStorage.getItem(key))??initial}catch{return initial}}
function save(key,value){try{localStorage.setItem(key,JSON.stringify(value))}catch{$('status').textContent='Device storage is full.'}}
let localProjects=false;
$('projects').onclick=()=>host('projects');
let tabs=[],active,connected=false,pending=false,attachment='',selected;
let chats=read('chats',[]),bookmarks=read('bookmarks',[]);
$('engine').value=read('engine','Google');
$('engine').onchange=()=>save('engine',$('engine').value);
function destination(raw){
 const input=raw.trim();if(!input)return '';
 if(/^https?:\/\//i.test(input))return input;
 if(!/\s/.test(input)&&/^[\w-]+(?:\.[\w-]+)+(:\d+)?(?:[/?#]|$)/i.test(input))return 'https://'+input;
 return ({DuckDuckGo:'https://duckduckgo.com/?q=',Google:'https://www.google.com/search?q=',Bing:'https://www.bing.com/search?q='}[$('engine').value]||'https://www.google.com/search?q=')+encodeURIComponent(input);
}
function button(text,fn,title){const b=document.createElement('button');b.textContent=text;b.onclick=fn;if(title)b.title=title;return b}
function bounds(){
 const r=$('viewport').getBoundingClientRect();host('bounds',{x:r.x,y:r.y,w:r.width,h:r.height});
}
new ResizeObserver(bounds).observe($('viewport'));
function drawTabs(){
 $('tabs').replaceChildren(...tabs.map(t=>{const row=document.createElement('div');row.className='tab'+(active===t.id?' active':'');row.append(button(t.title,()=>host('choose',{id:t.id}),t.title),button('×',()=>host('close',{id:t.id}),'Close tab'));return row}));
 const tab=tabs.find(t=>t.id===active);if(document.activeElement!==$('address'))$('address').value=tab?.url||'';
 $('start').hidden=!!tab?.url;$('star').textContent=bookmarks.some(x=>x.url===tab?.url)?'★':'☆';
 $('shortcuts').replaceChildren(...(bookmarks.length?bookmarks.slice(-8):[{title:'Wikipedia',url:'https://www.wikipedia.org/'},{title:'Internet Archive',url:'https://archive.org/'}]).map(t=>button(t.title,()=>host('navigate',{url:t.url}))));
 bounds();
}
for(const op of ['new','back','forward','reload','home'])$(op).onclick=()=>host(op);
for(const [id,field] of [['bar','address'],['search','query']])$(id).onsubmit=e=>{e.preventDefault();const url=destination($(field).value);if(url){$(field).blur();host('navigate',{url})}};
$('star').onclick=()=>{const t=tabs.find(x=>x.id===active);if(!t?.url)return;bookmarks=bookmarks.some(x=>x.url===t.url)?bookmarks.filter(x=>x.url!==t.url):[...bookmarks,{title:t.title,url:t.url}];save('bookmarks',bookmarks);drawTabs()};
$('ai').onclick=()=>{const open=$('assistant').hidden;$('assistant').hidden=$('history').hidden=!open;$('ai').setAttribute('aria-pressed',open);bounds();if(open)(connected?$('prompt'):$('key')).focus()};
$('cloud').onclick=()=>host('navigate',{url:'http://127.0.0.1:8747/'});
function drawChat(){
 const c=chats.find(x=>x.id===selected);
 if(c){$('thread').replaceChildren(...c.messages.map(m=>{const el=document.createElement('div');el.className='message '+m.role;el.textContent=m.content;return el}));$('thread').scrollTop=$('thread').scrollHeight}
 else{const h=document.createElement('h1');h.textContent='What’s on your mind?';$('thread').replaceChildren(h)}
 for(const [id,pin] of [['pins',true],['recent',false]])$(id).replaceChildren(...chats.filter(c=>!!c.pin===pin).map(c=>{const row=document.createElement('div');row.className='row';row.append(button(c.title,()=>{if(!pending){selected=c.id;drawChat()}},c.title),button(c.pin?'★':'☆',()=>{c.pin=!c.pin;save('chats',chats);drawChat()},c.pin?'Unpin chat':'Pin chat'));return row}));
 $('send').disabled=pending||!connected;$('model').disabled=pending||!connected;
}
$('provider').onchange=()=>{$('key').value='';$('status').textContent=$('provider').value==='openrouter'?'Your key and messages go directly to OpenRouter. Only free model IDs appear.':$('provider').value==='groq'?'Use a Groq Free Plan key. Your messages go to Groq.':'Use the private key from your Waypoint deployment.'};
$('fresh').onclick=()=>{if(!pending){selected=null;attachment='';$('attachment').value='';$('prompt').value='';drawChat();$('prompt').focus()}};
$('connect').onsubmit=e=>{e.preventDefault();host('models',{key:$('key').value,provider:$('provider').value});$('key').value='';$('status').textContent='Connecting…'};
$('attachment').onchange=async()=>{const f=$('attachment').files[0];attachment='';if(!f)return;if(f.size>8000){$('status').textContent='Choose a text file under 8 KB.';return}attachment=await f.text();$('status').textContent=f.name+' will be included with your next message.'};
$('mic').onclick=()=>{const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;$('prompt').focus();if(!Speech){$('status').textContent='Press Windows + H to dictate into the message.';return}
 const recognition=new Speech();recognition.onresult=e=>{$('prompt').value+=e.results[0][0].transcript};recognition.onerror=()=>{$('status').textContent='Press Windows + H to use Windows dictation.'};recognition.start()};
$('compose').onsubmit=e=>{e.preventDefault();if(!connected||pending||!$('prompt').value.trim())return;const content=[$('prompt').value.trim(),attachment].filter(Boolean).join('\n\n');if(content.length>4000){$('status').textContent='Keep the message and attachment under 4,000 characters.';return}
 let c=chats.find(x=>x.id===selected);if(!c){c={id:crypto.randomUUID(),title:$('prompt').value.trim().slice(0,55),messages:[]};selected=c.id;chats.unshift(c)}
 if($('browse').checked){
 const visit=/^(?:open|visit|go to)\s+(https?:\/\/\S+)$/i.exec(content);
 const search=/^search(?: for)?\s+(.+)/i.exec(content);
 if(!visit&&!search){$('status').textContent='Try “Open https://example.com” or “Search for vintage cameras”.';return}
 const url=visit?visit[1]:destination(search[1]);
 host('navigate',{url}); c.messages.push({role:'user',content},{role:'assistant',content:'Requested navigation in the active tab.'});
 $('prompt').value='';attachment='';$('attachment').value='';save('chats',chats);drawChat();$('status').textContent='';return;
 }
 c.messages.push({role:'user',content});pending=true;save('chats',chats);drawChat();$('status').textContent='Waiting for '+$('model').selectedOptions[0].textContent+'…';host('chat',{body:{model:$('model').value,messages:c.messages.slice(-12)}})};
$('prompt').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('compose').requestSubmit()}};
bridge.addEventListener('message',({data:m})=>{
 if(m.type==='tabs'){tabs=m.tabs;active=m.active;drawTabs()}
 if(m.type==='address'){$('address').focus();$('address').select()}
 if(m.type==='models'){const choices=m.data.filter(x=>x.id!=='demo');$('model').replaceChildren(...choices.map(x=>{const o=new Option(x.name+(x.status==='Setup required'?' · Setup required':''),x.id);o.disabled=x.status==='Setup required';return o}));
 const preferred=read('model','nemotron');$('model').value=choices.find(x=>x.id===preferred&&x.status!=='Setup required')?.id||choices.find(x=>x.status!=='Setup required')?.id||'';connected=!!$('model').value;$('connect').hidden=connected;$('status').textContent=connected?'':'No models available.';drawChat()}
 if(m.type==='projects'){localProjects=m.connected;$('projects').textContent=localProjects?'Disconnect local projects':'Run projects locally';$('status').textContent=localProjects?'Generated websites will save and run in the folder you selected.':'Local projects disconnected.'}
 if(m.type==='projectReady'){$('status').textContent='Running on this laptop · '+m.folder}
 if(m.type==='chat'){const c=chats.find(x=>x.id===selected);c.messages.push({role:'assistant',content:m.data.reply});pending=false;attachment='';$('attachment').value='';$('prompt').value='';$('status').textContent='';save('chats',chats);drawChat();if(localProjects && /^```html\s*$/im.test(m.data.reply)){host('runProject',{reply:m.data.reply})}}
 if(m.type==='error'){if(pending){chats.find(x=>x.id===selected)?.messages.pop();save('chats',chats)}pending=false;$('status').textContent=m.message;drawChat()}
});
$('model').onchange=()=>save('model',$('model').value);
document.onkeydown=e=>{if(!e.ctrlKey)return;const k=e.key.toLowerCase();if(k==='l'){$('address').focus();$('address').select()}else if(k==='t')host('new');else if(k==='w')host('close',{id:active});else return;e.preventDefault()};
drawChat();host('ready');
