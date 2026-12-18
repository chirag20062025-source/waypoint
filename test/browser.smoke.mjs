import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../server.mjs';
import { Chromium } from '../chromium.mjs';
import { DEMO } from '../pilot.mjs';

test('site API drives real Chromium through both workflows and private manual takeover', { timeout: 50000 }, async t => {
  const executable = process.env.CHROME_BIN;
  assert.ok(executable, 'Set CHROME_BIN to a Chromium executable.');
  if (process.env.CHROME_PROFILE_PARENT) await mkdir(process.env.CHROME_PROFILE_PARENT, { recursive: true });
  const ownerToken = 'waypoint-smoke-key-for-this-run';
  const planned = [];
  let launches = 0;
  let engine;
  const app = createApp({
    ownerToken,
    launcher: async () => {
      launches++;
      try {
        return engine = await Chromium.open(executable, process.env.CHROME_PROFILE_PARENT, {
          controlledWindowsFixture: process.env.WAYPOINT_WINDOWS_SMOKE === '1'
        });
      }
      catch (error) { t.diagnostic(error.cause?.message || error.message); throw error; }
    },
    planner: async (modelId, intent, signal) => {
      planned.push([modelId, intent]);
      await delay(250, undefined, { signal });
      return { action: intent };
    }
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(async () => { app.close(); await engine?.close(); });
  const base = 'http://127.0.0.1:' + app.address().port;
  async function request(path, method = 'GET', body, expected = 200, extraHeaders) {
    const response = await fetch(base + path, {
      method,
      headers: { authorization: 'Bearer ' + ownerToken, ...(body && { 'content-type': 'application/json' }), ...extraHeaders },
      body: body && JSON.stringify(body)
    });
    assert.equal(response.status, expected, path + ' ' + (response.status === expected ? '' : await response.text()));
    return response;
  }
  assert.match(await (await request('/')).text(), /Search or enter a website/);
  assert.equal((await fetch(base + '/api/models')).status, 401);
  assert.ok((await (await request('/api/models')).json()).some(model => model.id === 'demo'));
  const sessionId = 'a'.repeat(48);
  const launchHeaders = { 'x-waypoint-session-id': sessionId };
  await request('/api/session', 'POST', undefined, 400, { 'x-waypoint-session-id': 'invalid' });
  const concurrent = () => fetch(base + '/api/session', { method: 'POST', headers: { authorization: 'Bearer ' + ownerToken, ...launchHeaders } });
  const startResponses = await Promise.all([concurrent(), concurrent()]);
  assert.deepEqual(startResponses.map(response => response.status).sort(), [200, 201]);
  const [started, resumed] = await Promise.all(startResponses.map(response => response.json()));
  assert.equal(started.id, sessionId);
  assert.equal(resumed.id, started.id);
  assert.equal(launches, 1);
  const session = '/api/session/' + started.id;
  const control = async (op, fields, status) => (await request(session + '/control', 'POST', { op, ...fields }, status)).json();
  const state = async () => (await request(session)).json();
  async function waitFor(check) {
    for (let attempt = 0; attempt < 35; attempt++) {
      const value = await state();
      if (check(value)) return value;
      await delay(100);
    }
    assert.fail('Expected state did not arrive.');
  }

  const image = Buffer.from(await (await request(session + '/frame')).arrayBuffer());
  assert.equal(image.readUInt16BE(), 0xffd8);
  assert.ok(image.byteLength > 1000);
  assert.equal(started.url, DEMO + '/newtab');
  await control('navigate', { url: '/assets' }, 400);
  await control('run', { prompt: 'Check eligibility', model: 'demo' });
  await control('pause');
  assert.equal((await state()).phase, 'paused');
  await control('resume');
  const eligibility = await waitFor(value => value.phase === 'ready');
  assert.equal(eligibility.url, DEMO + '/rules');
  assert.equal(eligibility.pageText.title, 'Campaign rules');
  assert.match(eligibility.history.at(-1).text, /#TrailMixPartner/);
  await control('run', { prompt: 'Prepare a clipping brief', model: 'demo' });
  await control('cancel');
  assert.equal((await state()).url, DEMO + '/rules');
  await control('takeover');
  await control('run', { prompt: 'Check eligibility', model: 'demo' }, 400);
  await control('navigate', { url: 'http://127.0.0.1:8080/' }, 400);
  await control('navigate', { url: 'https://example.com/' }, 400);
  await control('navigate', { url: 'file:///etc/passwd' }, 400);
  assert.equal((await control('navigate', { url: '/signin' })).url, DEMO + '/signin');
  const { result: { value: point } } = await engine.page('Runtime.evaluate', {
    expression: '(() => { const r = document.querySelector("input[type=password]").getBoundingClientRect(); return { x: r.x + 5, y: r.y + 5 }; })()',
    returnByValue: true
  });
  await control('click', point);
  const sample = 'private-fixture-input';
  const afterInput = await control('type', { text: sample });
  assert.doesNotMatch(JSON.stringify(afterInput), new RegExp(sample));
  const { result: { value } } = await engine.page('Runtime.evaluate', {
    expression: 'document.querySelector("input[type=password]").value', returnByValue: true
  });
  assert.equal(value, sample);
  assert.equal((await control('release')).url, DEMO + '/');
  await control('run', { prompt: 'Prepare a clipping brief', model: 'demo' });
  const clipping = await waitFor(value => value.phase === 'ready');
  assert.equal(clipping.url, DEMO + '/assets');
  assert.match(clipping.history.at(-1).text, /00:14–00:34/);
  assert.ok(planned.some(([, intent]) => intent === 'clips'));
  await request(session, 'DELETE');
  await request(session, 'GET', undefined, 404);
});
