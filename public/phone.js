'use strict';
const statusText = document.getElementById('phone-status');
const decision = document.getElementById('decision');
let device = sessionStorage.getItem('waypoint-phone');
let current;
let reading = false;
const phoneBrowser = document.getElementById('phone-browser');
const frame = document.getElementById('phone-frame');
const feedback = document.getElementById('phone-feedback');
let frameUrl;
function clearScreen() {
  phoneBrowser.hidden = true;
  document.getElementById('phone-text').value = '';
  frame.removeAttribute('src');
  if (frameUrl) URL.revokeObjectURL(frameUrl);
  frameUrl = undefined;
}
async function call(action, body = {}) {
  const response = await fetch('/api/mobile/' + action, { method: 'POST', headers: { 'content-type': 'application/json', ...(device && { authorization: 'Bearer ' + device }) }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error('Open a fresh pairing link from your Waypoint workspace.');
  return response.json();
}
async function refresh() {
  if (reading) return;
  reading = true;
  try {
    const info = await call('phone');
    current = info.approval;
    if (info.handoff && !document.hidden) {
      const response = await fetch('/api/mobile/screen', { method: 'POST', headers: { authorization: 'Bearer ' + device, 'content-type': 'application/json' }, body: '{}' });
      if (response.ok) {
        const previous = frameUrl;
        frameUrl = URL.createObjectURL(await response.blob());
        frame.src = frameUrl;
        phoneBrowser.hidden = false;
        if (previous) URL.revokeObjectURL(previous);
      } else if (response.status !== 429) clearScreen();
    } else clearScreen();
    decision.hidden = current?.status !== 'waiting';
    statusText.textContent = info.handoff ? 'Your computer granted manual control for up to five minutes.' : !current ? 'Paired. Waiting for a website save.' : current.label + ' — ' + current.status;
  } catch (error) { clearScreen(); decision.hidden = true; statusText.textContent = error.message; }
  finally { reading = false; }
}
async function input(body) {
  try { await call('input', body); feedback.textContent = 'Sent.'; await refresh(); }
  catch (error) { feedback.textContent = error.message; await refresh(); }
}
frame.onclick = event => {
  const bounds = frame.getBoundingClientRect();
  if (!frame.naturalWidth || !bounds.width) return;
  input({ op: 'click', x: (event.clientX - bounds.left) * frame.naturalWidth / bounds.width, y: (event.clientY - bounds.top) * frame.naturalHeight / bounds.height });
};
document.getElementById('phone-type').onsubmit = event => {
  event.preventDefault();
  const field = document.getElementById('phone-text');
  if (field.value) input({ op: 'type', text: field.value });
  field.value = '';
};
for (const button of document.querySelectorAll('[data-key]')) button.onclick = () => input({ op: 'key', key: button.dataset.key });
for (const button of document.querySelectorAll('[data-scroll]')) button.onclick = () => input({ op: 'scroll', dy: Number(button.dataset.scroll) });
document.getElementById('phone-finish').onclick = async () => {
  try { await call('finish'); clearScreen(); await refresh(); } catch (error) { feedback.textContent = error.message; }
};
document.addEventListener('visibilitychange', () => { if (document.hidden) clearScreen(); else refresh(); });
for (const [id, status] of [['accept','approved'],['deny','denied']]) {
  document.getElementById(id).onclick = async () => {
    decision.hidden = true;
    try { await call('decide', { id: current.id, status }); } catch (error) { statusText.textContent = error.message; }
    await refresh();
  };
}
(async () => {
  const code = location.hash.slice(1);
  history.replaceState(null, '', '/phone');
  if (code) {
    device = (await call('pair', { code })).device;
    sessionStorage.setItem('waypoint-phone', device);
  }
  await refresh();
  setInterval(() => { if (!document.hidden && device) refresh(); }, 2000);
})().catch(error => { statusText.textContent = error.message; });
