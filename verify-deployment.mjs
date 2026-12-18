import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { catalog } from './models.mjs';

const { WAYPOINT_URL, WAYPOINT_OWNER_TOKEN, WAYPOINT_SMOKE_MODELS, WAYPOINT_SMOKE_PUBLIC } = process.env;
if (!WAYPOINT_URL || !WAYPOINT_OWNER_TOKEN) throw new Error('Set WAYPOINT_URL and WAYPOINT_OWNER_TOKEN.');
const site = new URL(WAYPOINT_URL);
const local = site.protocol === 'http:' && site.hostname === '127.0.0.1';
if (!(site.protocol === 'https:' || local) || site.pathname !== '/' || site.username || site.password || site.search || site.hash) {
  throw new Error('Use the HTTPS origin of Waypoint. Loopback is accepted for local testing.');
}
const modelIds = [...new Set((WAYPOINT_SMOKE_MODELS || '').split(',').map(value => value.trim()).filter(Boolean))];
if (modelIds.some(id => !catalog.some(model => model.id === id))) throw new Error('Choose model route IDs from the README.');

async function request(path, method = 'GET', body, status = 200) {
  const response = await fetch(new URL(path, site), {
    method, redirect: 'error', signal: AbortSignal.timeout(40000),
    headers: { authorization: 'Bearer ' + WAYPOINT_OWNER_TOKEN, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body)
  });
  assert.equal(response.status, status, method + ' returned an unexpected HTTP status.');
  return response;
}

const health = await fetch(new URL('/healthz', site), { redirect: 'error', signal: AbortSignal.timeout(10000) });
assert.equal(health.status, 200);
const models = await (await request('/api/models')).json();
for (const model of modelIds) assert.ok(models.some(option => option.id === model && option.status === 'Configured · unverified'), model + ' requires a configured endpoint.');
const initial = await (await request('/api/session', 'POST', undefined, 201)).json();
assert.match(initial.id, /^[a-f0-9]{48}$/);
const session = '/api/session/' + initial.id;
const send = async (op, body = {}, status = 200) => (await request(session + '/control', 'POST', { op, ...body }, status)).json();
const snapshot = async () => (await request(session)).json();

async function finishRun() {
  const deadline = Date.now() + 35000;
  do {
    const view = await snapshot();
    if (view.phase === 'ready') return view;
    if (view.phase === 'error' && view.history.at(-1)?.actor === 'System') {
      throw new Error(view.history.at(-1).text);
    }
    assert.equal(view.phase, 'running', 'The agent failed. Check the configured model endpoint and tool format.');
    await delay(500);
  } while (Date.now() < deadline);
  throw new Error('The agent did not finish within the smoke test limit.');
}

try {
  const frame = Buffer.from(await (await request(session + '/frame')).arrayBuffer());
  assert.equal(frame.readUInt16BE(), 0xffd8, 'Expected an actual Chromium screenshot.');
  await send('run', { model: 'demo', prompt: 'Check campaign eligibility' });
  assert.match((await finishRun()).url, /\/rules$/);
  await send('run', { model: 'demo', prompt: 'Prepare a clipping brief' });
  assert.match((await finishRun()).url, /\/assets$/);
  await send('takeover');
  await send('navigate', { url: 'http://127.0.0.1:8080/' }, 400);
  await send('release');
  console.log('Demo workflows and browser session verified.');

  for (const model of modelIds) {
    const chat = await (await request('/api/chat', 'POST', { model, messages: [
      { role: 'user', content: 'My sample website is named Moss Atlas.' },
      { role: 'assistant', content: 'I will remember the website name.' },
      { role: 'user', content: 'What is the name? Reply with the name only.' }
    ] })).json();
    assert.match(chat.reply, /Moss Atlas/i);
    console.log(model + ': live conversation with context verified.');
    for (const [prompt, expectedPath] of [
      ['Check campaign eligibility', '/rules'],
      ['Prepare a clipping brief', '/assets']
    ]) {
      await send('run', { model, prompt });
      const latest = await finishRun();
      assert.equal(new URL(latest.url).pathname, expectedPath);
      assert.equal(latest.history.at(-1)?.actor, 'Model draft');
      console.log(model + ': live tool call verified for ' + prompt.toLowerCase() + '.');
    }
  }
  if (WAYPOINT_SMOKE_PUBLIC) {
    const page = new URL(WAYPOINT_SMOKE_PUBLIC);
    assert.ok(page.protocol === 'https:' && (initial.userPublicHosts || initial.publicHosts.includes(page.hostname)));
    await send('takeover');
    const visited = await send('navigate', { url: page.href });
    assert.equal(visited.publicMode, true);
    assert.ok(visited.publicHosts.includes(page.hostname));
    let opened = visited;
    for (let attempt = 0; attempt < 10 && opened.url !== page.origin; attempt++) {
      await delay(300);
      opened = await snapshot();
    }
    assert.equal(opened.url, page.origin);
    assert.equal(opened.pageText, null);
    await send('release', {}, 400);
    console.log('Approved HTTPS site verified in manual control.');
  }
} finally {
  await request(session, 'DELETE');
}
