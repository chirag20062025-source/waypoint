'use strict';

(() => {
  const layout = byId('workspace-layout');
  const historyPanel = byId('chat-history-panel');
  const panel = byId('conversation-panel');
  const home = byId('home-mode');
  const ai = byId('ai-mode');
  const picker = byId('chat-model');
  const input = byId('chat-input');
  const submit = byId('chat-send');
  const newChat = byId('new-chat');
  const list = byId('chat-list');
  const messages = byId('chat-messages');
  const status = byId('chat-status');
  const storage = 'waypoint-conversations-v1';
  let chats = [];
  let selected;
  let request;
  let taskPaused = false;
  const pauseTask = byId('task-pause');
  pauseTask.onclick = () => {
    taskPaused = !taskPaused;
    pauseTask.textContent = taskPaused ? 'Resume task' : 'Pause task';
  };
  async function runBrowserTask(content, model, signal) {
    const session = id;
    const tab = state?.tabs?.find(item => item.active)?.id;
    const sites = [];
    const task = content.replace(/https:\/\/[^\s<>"']+/gi, match => {
      const url = new URL(match);
      if (url.username || url.password) throw new Error('Use an address without credentials.');
      sites.push(url.href);
      return 'SITE_' + sites.length;
    });
    const { steps } = await api('/api/browser-plan', 'POST', { model, messages: [{ role: 'user', content: task }],
      groqKey: connectedModels.includes(model) ? personalKey : undefined }, undefined, signal);
    const commands = steps.map(({ op, value }) => {
      if (op === 'visit') {
        const url = sites[Number(value.slice(5)) - 1];
        if (!url) throw new Error('The model requested an address outside this instruction.');
        return ['navigate', { url }, 'Open ' + new URL(url).origin];
      }
      if (op === 'find') return ['findText', { phrase: value }, 'Find “' + value + '”'];
      if (op === 'follow') return ['followLink', { label: value }, 'Follow “' + value + '”'];
      if (op === 'scroll') return ['scroll', { dy: value === 'down' ? 480 : -480 }, 'Scroll ' + value];
      return [op, {}, op];
    });
    pauseTask.hidden = false;
    if (state?.mode !== 'manual' && !await send('takeover')) throw new Error('The browser is unavailable.');
    for (const [index, [op, fields, label]] of commands.entries()) {
      status.textContent = 'Step ' + (index + 1) + ' of ' + commands.length + ' · ' + label;
      while (taskPaused && !signal.aborted) await new Promise(resolve => setTimeout(resolve, 180));
      signal.throwIfAborted();
      if (id !== session || state?.tabs?.find(item => item.active)?.id !== tab || state?.mode !== 'manual') throw new Error('Browser control changed. Task stopped.');
      if (!await send(op, fields)) throw new Error(byId('notice').textContent || 'The browser action failed.');
    }
    return 'Completed ' + commands.map(command => command[2]).join(' → ') + '.';
  }
  let directory;
  const phone = (action, body = {}) => api('/api/mobile/' + action, 'POST', body);
  byId('phone-handoff').onclick = async () => {
    try {
      await phone('handoff', { session: id });
      inform('Open the paired phone tab. It has manual control for up to five minutes.');
    } catch (error) { inform(error.message); }
  };
  byId('phone-return').onclick = async () => {
    try { await phone('finish'); inform('Phone control ended.'); } catch (error) { inform(error.message); }
  };
  const pairingCanvas = byId('pair-qr');
  let pairingTimer;
  function clearPairing() {
    clearTimeout(pairingTimer);
    pairingCanvas.width = 0;
    pairingCanvas.hidden = true;
    byId('pair-link').value = '';
    byId('pair-link').hidden = true;
  }
  function drawPairing(url) {
    const symbol = qrcode(0, 'M');
    symbol.addData(url);
    symbol.make();
    const count = symbol.getModuleCount();
    const scale = 4;
    pairingCanvas.width = pairingCanvas.height = (count + 8) * scale;
    const ctx = pairingCanvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, pairingCanvas.width, pairingCanvas.height);
    ctx.fillStyle = 'black';
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        if (symbol.isDark(row, col)) ctx.fillRect((col + 4) * scale, (row + 4) * scale, scale, scale);
      }
    }
    pairingCanvas.hidden = false;
  }
  for (const [button, action] of [['pair-phone','invite'], ['forget-phone','revoke']]) {
    byId(button).onclick = async () => {
      const link = byId('pair-link');
      clearPairing();
      byId('pair-phone').disabled = byId('forget-phone').disabled = true;
      try {
        const result = await phone(action);
        if (result.code) {
          link.value = location.origin + '/phone#' + result.code;
          link.hidden = false;
          drawPairing(link.value);
          pairingTimer = setTimeout(() => {
            clearPairing();
            byId('pair-status').textContent = 'Pairing link expired. Choose Pair phone for a new code.';
          }, 120000);
        }
        byId('pair-status').textContent = result.code ? 'Scan with your phone camera or open the private link within two minutes. Keep the phone tab open.' : 'Phone disconnected.';
      } catch (error) { byId('pair-status').textContent = error.message; }
      finally { byId('pair-phone').disabled = byId('forget-phone').disabled = false; }
    };
  }
  const folderButton = byId('project-folder');
  const folderStatus = byId('folder-status');
  if (!window.showDirectoryPicker) {
    folderButton.disabled = true;
    folderStatus.textContent = 'Open Waypoint in desktop Chrome or Edge for direct saving.';
  }
  folderButton.addEventListener('click', async () => {
    if (directory) {
      directory = undefined;
      byId('project-preview').hidden = true;
      byId('project-preview').removeAttribute('href');
      folderButton.textContent = 'Connect project folder';
      folderStatus.textContent = '';
      return;
    }
    try {
      directory = await window.showDirectoryPicker({ mode: 'readwrite', id: 'waypoint-projects' });
      folderButton.textContent = 'Disconnect folder';
      folderStatus.textContent = 'Generated websites will save in ' + directory.name;
    } catch (error) {
      if (error.name !== 'AbortError') folderStatus.textContent = 'Folder access was unavailable. Open Waypoint directly in desktop Chrome or Edge.';
    }
  });

  const chatProjects = new WeakMap();
  async function saveWebsite(reply, target, chat) {
    const html = /^```html[ \t]*\r?\n([\s\S]*?)^```/im.exec(reply)?.[1];
    if (!html || !/<!doctype html>|<html[\s>]/i.test(html) || directory !== target) return;
    try {
      if ((await phone('state')).paired) {
        const { approval } = await phone('request', { folder: target.name });
        folderStatus.textContent = 'Approve this save on your paired phone.';
        let confirmed = false;
        while (Date.now() < approval.expires && directory === target) {
          await new Promise(resolve => setTimeout(resolve, 1200));
          const { approval: next } = await phone('state');
          if (next?.id !== approval.id) break;
          if (next.status === 'waiting') continue;
          confirmed = next.status === 'approved';
          break;
        }
        if (!confirmed) { folderStatus.textContent = 'The save did not receive phone approval.'; return; }
      }
      if (directory !== target) return;
      const previous = chatProjects.get(chat);
      let project;
      let file;
      if (previous?.target === target) {
        try {
          const existing = await previous.project.getFileHandle('index.html');
          if (await (await existing.getFile()).text() === previous.html) {
            const backup = await previous.project.getFileHandle('revision-' + crypto.randomUUID() + '.html', { create: true });
            const writer = await backup.createWritable();
            try { await writer.write(previous.html); await writer.close(); }
            catch (error) { await writer.abort().catch(() => {}); throw error; }
            project = previous.project;
            file = existing;
          }
        } catch (error) { if (error.name !== 'NotFoundError') throw error; }
      }
      if (directory !== target) return;
      if (!project) {
        project = await target.getDirectoryHandle('waypoint-' + crypto.randomUUID(), { create: true });
        file = await project.getFileHandle('index.html', { create: true });
      }
      const writer = await file.createWritable();
      try {
        await writer.write(html);
        await writer.close();
      } catch (error) {
        await writer.abort().catch(() => {});
        throw error;
      }
      chatProjects.set(chat, { target, project, html });
      folderStatus.textContent = 'Saved ' + target.name + '/' + project.name + '/index.html';
      void showPreview(project, target);
    } catch {
      folderStatus.textContent = 'The website could not be saved. Use Download HTML or reconnect the folder.';
    }
  }

  let previewVersion = 0;
  async function showPreview(project, target) {
    const version = ++previewVersion;
    const link = byId('project-preview');
    link.hidden = true;
    for (let attempt = 0; attempt < 12; attempt++) {
      if (directory !== target || version !== previewVersion) return;
      try {
        const handle = await project.getFileHandle('waypoint-preview.json');
        const file = await handle.getFile();
        if (file.size > 300) return;
        const { url } = JSON.parse(await file.text());
        if (/^http:\/\/127\.0\.0\.1:\d{1,5}\/project\/[a-f0-9-]{36}\/$/.test(url) && directory === target && version === previewVersion) {
          link.href = url;
          link.hidden = false;
        }
        return;
      } catch { await new Promise(resolve => setTimeout(resolve, 350)); }
    }
  }

  try { chats = JSON.parse(localStorage.getItem(storage) || '[]'); } catch {}
  if (!Array.isArray(chats)) chats = [];
  chats = chats.filter(chat => chat && typeof chat.id === 'string' && Array.isArray(chat.messages)).slice(0, 25);
  selected = chats[0];

  function save() {
    try { localStorage.setItem(storage, JSON.stringify(chats.slice(0, 25))); }
    catch { byId('chat-storage-note').textContent = 'Device storage is unavailable.'; }
  }

  const split = byId('split-chat');
  function showBrowserPane(visible) {
    layout.classList.toggle('split-chat', visible);
    split.setAttribute('aria-pressed', String(visible));
    split.textContent = visible ? 'Full chat' : 'Show browser';
  }
  split.onclick = () => showBrowserPane(!layout.classList.contains('split-chat'));
  let waitingForSession = false;
  function showChat(enabled) {
    waitingForSession = enabled && !id;
    if (waitingForSession) {
      byId('access').focus();
      return;
    }
    showBrowserPane(false);
    home.setAttribute('aria-pressed', String(!enabled));
    ai.setAttribute('aria-pressed', String(enabled));
    layout.classList.toggle('with-chat', enabled);
    byId('chat-jump').hidden = !enabled;
    panel.hidden = historyPanel.hidden = !enabled;
    if (enabled) {
      input.focus({preventScroll:true});
      messages.parentElement.scrollTop = messages.parentElement.scrollHeight;
    }
  }

  function controlsForChat() {
    picker.disabled = !id || Boolean(request);
    newChat.disabled = Boolean(request);
    input.disabled = !id || Boolean(request);
    submit.disabled = !id || (!request && (!picker.value || picker.selectedOptions[0]?.disabled || !input.value.trim()));
    setText(submit, request ? 'Stop' : 'Send');
  }

  function addReplyContent(row, content) {
    const blocks = content.split(/(```[\w-]*[ \t]*\r?\n[\s\S]*?```)/g);
    for (const block of blocks.filter(Boolean)) {
      const fence = /^```([\w-]*)[ \t]*\r?\n([\s\S]*?)```$/.exec(block);
      if (!fence) {
        const prose = document.createElement('p');
        prose.textContent = block.trim();
        row.append(prose);
        continue;
      }
      const code = document.createElement('pre');
      code.textContent = fence[2];
      row.append(code);
      if (fence[1].toLowerCase() === 'html' && /<!doctype html>|<html[\s>]/i.test(fence[2])) {
        const download = document.createElement('button');
        download.type = 'button';
        download.textContent = 'Download HTML';
        download.addEventListener('click', () => {
          const file = URL.createObjectURL(new Blob([fence[2]], { type: 'text/html' }));
          const link = document.createElement('a');
          link.href = file;
          link.download = 'waypoint-site.html';
          link.click();
          setTimeout(() => URL.revokeObjectURL(file), 1500);
        });
        row.append(download);
      }
    }
  }

  function render() {
    byId('pin-chat').disabled = !selected;
    byId('pin-chat').textContent = selected?.pinned ? 'Unpin chat' : 'Pin chat';
    list.replaceChildren(...[...chats].sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)).map(chat => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = (chat.pinned ? '★ ' : '') + (chat.messages[0]?.content.slice(0, 60) || 'New chat');
      button.setAttribute('aria-pressed', String(chat === selected));
      button.disabled = Boolean(request);
      button.addEventListener('click', () => { selected = chat; render(); });
      return button;
    }));
    byId('chat-welcome').hidden = Boolean(selected?.messages.length);
    messages.replaceChildren(...(selected?.messages || []).map(message => {
      const row = document.createElement('li');
      row.dataset.role = message.role;
      const name = document.createElement('strong');
      name.textContent = message.role === 'user' ? 'You' : message.model || 'Waypoint';
      row.append(name);
      if (message.role === 'user') {
        const prose = document.createElement('p');
        prose.textContent = message.content;
        row.append(prose);
        if (message.failed) {
          const issue = document.createElement('p');
          issue.className = 'chat-error';
          issue.setAttribute('role', 'alert');
          issue.textContent = message.failed;
          const retry = document.createElement('button');
          retry.type = 'button';
          retry.textContent = 'Retry';
          retry.disabled = Boolean(request);
          retry.onclick = () => {
            if (input.value.trim() && input.value.trim() !== message.content) {
              status.textContent = 'Send or clear your draft before retrying.';
              return;
            }
            input.value = message.content;
            controlsForChat();
            byId('chat-form').requestSubmit();
          };
          row.append(issue);
          if (message === selected.messages.at(-1)) row.append(retry);
        }
      } else {
        addReplyContent(row, message.content);
      }
      return row;
    }));
    messages.parentElement.scrollTop = messages.parentElement.scrollHeight;
    controlsForChat();
  }

  byId('pin-chat').onclick=()=>{if(selected){selected.pinned=!selected.pinned;save();render()}};
  byId('chat-file').onchange=async event=>{
    const file=event.target.files[0]; if(!file)return;
    if(file.size>8000){status.textContent='Choose a smaller text file.';return;}
    const value=input.value+'\n'+await file.text();
    if(value.length>4000){status.textContent='The message and file exceed 4,000 characters.';return;}
    input.value=value.trim();event.target.value='';controlsForChat();input.focus();
  };
  byId('chat-dictate').onclick=()=>{input.focus();const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!Speech){status.textContent='Use your keyboard dictation control, or Windows + H.';return;}
    const speech=new Speech();speech.onresult=e=>{input.value=(input.value+' '+e.results[0][0].transcript).trim().slice(0,4000);controlsForChat()};
    speech.onerror=()=>{status.textContent='Dictation unavailable. Use your keyboard dictation control.'};speech.start();};
  function clipping() {
    byId('studio-launch').click();
    return 'Video editor opened in Clip studio. Select a profile and approved MP4 files to create vertical highlights.';
  }

  home.addEventListener('click', () => showChat(false));
  ai.addEventListener('click', () => showChat(true));
  newChat.addEventListener('click', () => {
    selected = undefined;
    input.value = '';
    status.textContent = id ? '' : 'Open the private browser session to connect AI chat.';
    render();
    input.focus();
  });
  input.addEventListener('input', controlsForChat);
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || request) return;
    event.preventDefault();
    if (!submit.disabled) byId('chat-form').requestSubmit();
  });
  function providerNote() {
    if (localEdition && picker.value==='qwen-small') {
      byId('provider-note').textContent='Qwen runs on this laptop. It loads when you send and unloads after each reply.';
      return;
    }
    if (picker.value.startsWith('nemotron')) {
      byId('provider-note').textContent = 'Use public or sample information. NVIDIA may log requests to its free endpoints to improve its services.';
      return;
    }
    byId('provider-note').textContent = picker.value === 'liquid'
      ? 'Liquid may retain your prompts and replies and use them for model training. Use sample or public information.'
      : 'The selected provider receives your messages. Keep passwords and private data out of chat.';
  }
  picker.addEventListener('change', () => { try { localStorage.setItem('waypoint-chat-model',picker.value); } catch {} providerNote(); controlsForChat(); });
  document.addEventListener('waypoint-state', () => {
    controlsForChat();
    if (id && waitingForSession) showChat(true);
    if (!id && layout.classList.contains('with-chat')) showChat(false);
    if (!request && !id) status.textContent = 'Open the private browser session to connect AI chat.';
  });
  let personalKey;
  let connectedModels = [];
  let providerModels = [];
  const setup = byId('groq-setup');
  byId('groq-open').onclick = () => setup.showModal();
  byId('groq-close').onclick = () => setup.close();
  setup.onclose = () => { byId('groq-secret').value = ''; };
  function disconnectGroq() {
    personalKey = undefined;
    connectedModels = [];
    byId('groq-remove').hidden = true;
    byId('groq-result').textContent = '';
    if (id) updatePicker();
  }
  byId('groq-remove').onclick = disconnectGroq;
  document.addEventListener('waypoint-state', () => { if (!id && personalKey) disconnectGroq(); });
  byId('groq-form').onsubmit = async event => {
    event.preventDefault();
    const token = byId('groq-secret').value.trim();
    byId('groq-secret').value = '';
    const current = id;
    try {
      const names = await api('/api/groq','POST',{token});
      if (!current || current !== id) return;
      if (!names.length) throw new Error('This key has no GPT-OSS models.');
      connectedModels = names.map(name => name.endsWith('120b') ? 'gpt-oss-120b' : 'gpt-oss');
      personalKey = token;
      byId('groq-remove').hidden = false;
      byId('groq-result').textContent = 'Connected in this tab.';
      updatePicker();
      picker.value = connectedModels[0];
      picker.dispatchEvent(new Event('change'));
      setup.close();
    } catch(error) { byId('groq-result').textContent = error.message; }
  };
  document.addEventListener('waypoint-models', event => {
    providerModels = event.detail.filter(model => model.id !== 'demo');
    updatePicker();
  });
  function updatePicker() {
    const available = providerModels.map(model => connectedModels.includes(model.id)
      ? {...model,name:model.name+' · Groq',status:'Connected'} : model);
    picker.replaceChildren(...available.map(model => {
      const option = new Option(model.name + (model.status === 'Setup required' ? ' · Setup required' : model.recentChat ? ' · '+model.recentChat : ''), model.id);
      option.dataset.name = model.name;
      option.disabled = model.status === 'Setup required';
      return option;
    }));
    let preferred; try { preferred=localStorage.getItem('waypoint-chat-model'); } catch {} 
    picker.value = available.find(model => model.id === preferred && model.status !== 'Setup required')?.id || available.find(model => model.id === 'nemotron' && model.status !== 'Setup required')?.id ||
      available.find(model => model.status !== 'Setup required')?.id || '';
    status.textContent = picker.value ? 'Messages you send go to the selected model provider.' : 'Connect a model endpoint to send messages.';
    providerNote();
    controlsForChat();
  }
  byId('chat-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (request) { request.abort(); return; }
    if (submit.disabled) return;
    const content = input.value.trim();
    const visit = /^(?:open|visit|go to)\s+(https:\/\/[^\s]+?)(?:\s+and\s+find\s+(.{1,200}))?\s*$/i.exec(content);
    const find = /^find\s+(.{1,200})\s+on this page[.!]?$/i.exec(content);
    const targetFolder = directory;
    const model = picker.value;
    const speaker = picker.selectedOptions[0].dataset.name;
    const browserTask = byId('browser-task').checked;
    if (!selected) {
      selected = { id: crypto.randomUUID(), messages: [] };
      chats.unshift(selected);
      chats.length = Math.min(chats.length, 25);
    }
    const chat = selected;
    const userMessage = { role: 'user', content: browserTask ? 'Run a browser task.' : visit ? 'Open a website in my browser.' : find ? 'Find text on this page.' : content };
    const previous = chat.messages.at(-1);
    if (previous?.failed && previous.content === content) chat.messages.pop();
    chat.messages.push(userMessage);
    input.value = '';
    const controller = new AbortController();
    request = controller;
    status.textContent = 'Waiting for ' + speaker + '…';
    save();
    render();
    try {
      const startClipping = /^start clipping[.!]?$/i.test(content);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(55000)]);
      const context = chat.messages.filter(message => !message.failed).slice(-16).map(message => ({ role: message.role, content: message.content.slice(0, 4000) }));
      if (browserTask || visit || find) showBrowserPane(true);
      let result;
      if (browserTask) {
        result = await runBrowserTask(content, model, signal);
      } else if (visit || find) {
        const url = visit && new URL(visit[1]);
        if (url?.username || url?.password) throw new Error('Use a public HTTPS address without sign-in details.');
        if (state?.mode !== 'manual' && !await send('takeover')) throw new Error('Could not take browser control.');
        if (url && !await send('navigate', { url: url.href })) throw new Error(byId('notice').textContent || 'The website could not be opened.');
        const phrase = find?.[1] || visit?.[2];
        if (phrase && !await send('findText', { phrase })) throw new Error(byId('notice').textContent || 'The requested text was unavailable.');
        result = (url ? 'Opened ' + url.origin + '. ' : '') + (phrase ? 'Selected the requested text. ' : '') + 'You have manual control.';
      } else result = startClipping
        ? clipping()
        : (await api('/api/chat', 'POST', { model, messages: context,
          groqKey: connectedModels.includes(model) ? personalKey : undefined }, undefined, signal)).reply;
      chat.messages.push({ role: 'assistant', model: startClipping || visit || find || browserTask ? 'Waypoint browser' : speaker, content: result });
      if (targetFolder && !startClipping) await saveWebsite(result, targetFolder, chat);
      status.textContent = '';
    } catch (error) {
      if (chat.messages.at(-1) !== userMessage) {
        status.textContent = 'Reply received. Could not save the project. ' + error.message;
      } else if (controller.signal.aborted || browserTask || visit || find) {
        chat.messages.pop();
        input.value = content;
        status.textContent = controller.signal.aborted ? 'Reply stopped.' : error.message;
      } else {
        const reason = /429/.test(error.message) ? 'reached its rate limit' :
          /timeout|timed out/i.test(error.message) ? 'took too long to reply' : 'could not return a reply';
        userMessage.failed = speaker + ' ' + reason + '. Retry or choose another model and retry.';
        status.textContent = '';
      }
    } finally {
      taskPaused = false;
      pauseTask.textContent = 'Pause task';
      pauseTask.hidden = true;
      request = undefined;
      save();
      render();
      if (!byId('studio').open) input.focus();
    }
  });
  render();
})();

