import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { createApp } from '../server.mjs';
import { Chromium } from '../chromium.mjs';
import { plan } from '../models.mjs';

test('the website guides file launch, reconnects, and controls a live session on desktop and mobile', { timeout: 65000 }, async t => {
  const executable = process.env.CHROME_BIN;
  assert.ok(executable, 'Set CHROME_BIN to a Chromium executable.');
  const fixture = process.platform === 'win32' && process.env.WAYPOINT_WINDOWS_SMOKE === '1';
  if (process.env.CHROME_PROFILE_PARENT) await mkdir(process.env.CHROME_PROFILE_PARENT, { recursive: true });
  const ownerToken = 'waypoint-ui-smoke-owner-key';
  process.env.NEMOTRON_BASE_URL = 'https://fixture.invalid/v1';
  process.env.NEMOTRON_MODEL = 'fixture-chat';
  process.env.NEMOTRON_API_KEY = 'fixture-key';
  const chatCalls = [];
  const app = createApp({
    ownerToken,
    chat: async (model, messages) => {
      chatCalls.push({ model, messages });
      if (messages[0].content.startsWith('Follow Overview')) return '[{"op":"follow","value":"Overview"},{"op":"find","value":"Morning ridge"}]';
      return messages.length === 1 ? 'Ready to make a site.' : '```html\n<!doctype html><html><h1>Trail Notes</h1></html>\n```';
    },
    launcher: () => Chromium.open(executable, process.env.CHROME_PROFILE_PARENT, { controlledWindowsFixture: fixture }),
    planner: async (modelId, intent, signal) => {
      await delay(750, undefined, { signal });
      return plan(modelId === 'nemotron' ? 'demo' : modelId, intent, signal);
    }
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => app.close());
  const ui = await chromium.launch({
    executablePath: executable,
    chromiumSandbox: !fixture,
    args: fixture ? ['--disable-gpu', '--in-process-gpu'] : []
  });
  t.after(() => ui.close());
  const source = await ui.newPage();
  await source.goto(new URL('../public/index.html', import.meta.url).href);
  await source.getByRole('heading', { name: 'Open Waypoint from its website' }).waitFor();
  assert.equal(await source.getByLabel('Waypoint access key').isVisible(), false);
  await source.close();

  const page = await ui.newPage({ viewport: { width: 1280, height: 900 }, hasTouch: true });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + app.address().port);
  await page.route('**/api/session', route => route.fulfill({
    status: 429, json: { error: 'All browser slots are in use.' }
  }), { times: 1 });
  await page.getByLabel('Waypoint access key').fill(ownerToken);
  await page.getByRole('button', { name: 'Open browser' }).click();
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  assert.equal(await page.locator('#access').isVisible(), false);
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('textbox', { name: 'Search or enter a website' }).waitFor();
  await page.locator('#tools-toggle').click();
  const model = page.getByLabel('Model', { exact: true });
  await page.getByRole('button', { name: 'New browser tab' }).click();
  await page.getByRole('button', { name: '1 · New tab' }).click();
  await page.getByRole('button', { name: 'Close current tab' }).click();
  await page.waitForFunction(() => document.querySelectorAll('#tab-list button').length === 1);
  assert.ok(await model.locator('option').count() >= 6);
  await model.selectOption('llama');
  assert.equal(await page.getByRole('button', { name: 'Run command' }).isDisabled(), true);
  await model.selectOption('demo');
  await page.getByRole('button', { name: 'Check eligibility' }).click();
  await page.getByRole('button', { name: 'Run command' }).click();
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByText('Agent paused', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.getByText('The sample creator meets', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'AI chat', exact: true }).click();
  assert.equal(await page.locator('#browser-panel').isVisible(), false);
  assert.equal(await page.locator('.bar').isVisible(), false);
  assert.ok(await page.locator('#conversation-panel').evaluate(panel =>
    Math.abs(panel.getBoundingClientRect().bottom - innerHeight) < 2));
  await page.getByRole('button', { name: 'Show browser' }).click();
  assert.equal(await page.locator('#browser-panel').isVisible(), true);
  await page.getByRole('button', { name: 'Full chat' }).click();
  await page.route('**/api/chat', route => route.fulfill({
    status: 422, json: { error: 'The model provider returned an invalid response.' }
  }), { times: 1 });
  await page.locator('#chat-input').fill('Create a photo studio website');
  await page.locator('#chat-input').press('Enter');
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.locator('#chat-messages [data-role=assistant]').waitFor();
  assert.equal(await page.locator('#chat-messages [data-role=user]').count(), 1);
  await page.locator('#new-chat').click();
  await page.locator('#chat-connections > summary').click();
  await page.evaluate(() => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('sample-projects', { create: true });
    document.getElementById('project-folder').disabled = false;
  });
  await page.getByRole('button', { name: 'Connect project folder' }).click();
  await page.getByText('Phone approvals', { exact: true }).click();
  await page.getByRole('button', { name: 'Pair phone' }).click();
  await page.locator('#pair-qr').waitFor();
  assert.ok(await page.locator('#pair-qr').evaluate(canvas => canvas.width > 100));
  const link = page.getByLabel('Private pairing link for your phone');
  await link.waitFor();
  const phonePage = await ui.newPage({ viewport: { width: 390, height: 844 } });
  await phonePage.goto(await link.inputValue());
  await phonePage.getByText('Paired. Waiting for a website save.').waitFor();
  const chatMessage = page.getByRole('textbox', { name: 'Message Waypoint' });
  const sendMessage = page.getByRole('button', { name: 'Send', exact: true });
  await chatMessage.fill('Help me build a website.');
  await sendMessage.click();
  await page.getByText('Ready to make a site.', { exact: true }).waitFor();
  await chatMessage.fill('Call it Trail Notes.');
  await sendMessage.click();
  await phonePage.getByRole('button', { name: 'Approve save' }).click();
  await page.getByRole('button', { name: 'Download HTML', exact: true }).waitFor();
  await page.getByText(/^Saved sample-projects\/waypoint-/).waitFor();
  const savedSite = await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('sample-projects');
    for await (const project of root.values()) {
      const file = await project.getFileHandle('index.html');
      return (await file.getFile()).text();
    }
  });
  assert.match(savedSite, /Trail Notes/);
  assert.equal(chatCalls.at(-1).model, 'nemotron');
  assert.deepEqual(chatCalls.at(-1).messages.map(message => message.role), ['user', 'assistant', 'user']);
  await chatMessage.fill('Revise the site.');
  await sendMessage.click();
  await phonePage.getByRole('button', { name: 'Approve save' }).click();
  await page.getByText(/^Saved sample-projects\/waypoint-/).waitFor();
  const versions = await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('sample-projects');
    const names = [];
    for await (const project of root.values()) {
      for await (const file of project.values()) names.push(project.name + '/' + file.name);
    }
    return names;
  });
  assert.equal(new Set(versions.map(name => name.split('/')[0])).size, 1);
  assert.ok(versions.some(name => name.includes('/revision-')));
  await chatMessage.fill('start clipping');
  await sendMessage.click();
  await page.getByText(/Video editor opened/).waitFor();
  await page.locator('#studio').waitFor();
  for (const [profile,count] of [['motivation',1],['gaming',1],['sports',4]]) {
    await page.locator('[data-profile="'+profile+'"]').click();
    assert.equal(await page.locator('#clip-topic option').count(),count);
  }
  await page.locator('#studio-close').click();
  await page.getByRole('button', { name: 'Home', exact: true }).click();

  const before = await page.evaluate(() => JSON.parse(sessionStorage.getItem('waypoint-session')).id);
  assert.equal(await page.evaluate(secret => JSON.stringify(sessionStorage).includes(secret), ownerToken), false);
  await page.context().setOffline(true);
  await page.getByText('Reconnecting', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Run command' }).isDisabled(), true);
  await page.context().setOffline(false);
  await page.getByText('Connection restored.', { exact: false }).waitFor();
  await page.getByText('The sample creator meets', { exact: false }).waitFor();
  await page.reload();
  await page.getByText('The sample creator meets', { exact: false }).waitFor();
  assert.equal(await page.locator('#access').isVisible(), false);
  const grant = (await page.context().cookies()).find(cookie => cookie.name === '__Host-waypoint-' + before);
  assert.ok(grant?.httpOnly && grant.secure && grant.sameSite === 'Strict');
  await page.getByRole('button', { name: 'AI chat', exact: true }).click();
  await page.getByRole('button', { name: 'Help me build a website.', exact: true }).waitFor();
  await page.getByText('Ready to make a site.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('waypoint-session')).id), before);

  let takeoverRequests = 0;
  await page.route('**/api/session/*/control', async route => {
    if (route.request().postDataJSON().op !== 'takeover') return route.continue();
    takeoverRequests++;
    if (takeoverRequests > 1) return route.continue();
    const committed = await route.fetch();
    assert.equal(committed.status(), 200);
    await route.abort('failed');
  });
  await page.getByRole('button', { name: 'Take over' }).click();
  await page.getByText('Connection interrupted.', { exact: false }).waitFor();
  await page.getByText('Manual control', { exact: true }).waitFor();
  assert.equal(takeoverRequests, 1);
  await page.getByRole('button', { name: 'Continue on paired phone' }).click();
  const remoteFrame = phonePage.getByRole('img', { name: 'Current page in your cloud browser' });
  await remoteFrame.waitFor();
  await phonePage.getByRole('button', { name: 'Next field' }).click();
  await phonePage.getByText('Sent.', { exact: true }).waitFor();
  await phonePage.getByRole('button', { name: 'Finish', exact: true }).click();
  await remoteFrame.waitFor({ state: 'hidden' });
  const revoked = await phonePage.evaluate(async () => (await fetch('/api/mobile/input', {
    method: 'POST', headers: { authorization: 'Bearer ' + sessionStorage.getItem('waypoint-phone'), 'content-type': 'application/json' },
    body: JSON.stringify({ op: 'key', key: 'Tab' })
  })).status);
  assert.equal(revoked, 403);
  await page.getByRole('textbox', { name: 'Browser address' }).fill('/assets');
  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await page.getByText('Navigated to a demo page.', { exact: false }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Browser address' }).inputValue(), 'https://studio.waypoint.invalid/assets');
  await page.getByRole('button', { name: 'Return to agent' }).click();
  await page.getByText('Agent ready', { exact: true }).waitFor();
  if (await page.locator('#prompt-panel').isHidden()) await page.locator('#tools-toggle').click();
  await page.getByRole('button', { name: 'Prepare clipping brief' }).click();
  await page.getByRole('button', { name: 'Run command' }).click();
  await page.getByRole('complementary', { name: 'Browser tools' }).getByText('Use the sample source', { exact: false }).waitFor();

  await page.setViewportSize({ width: 375, height: 812 });
  const tools = page.getByRole('button', {name:'Tools',exact:true});
  if (await tools.getAttribute('aria-expanded') !== 'true') await tools.tap();
  const drawer = await page.locator('#prompt-panel').boundingBox();
  assert.ok(drawer && drawer.x >= 0 && drawer.x + drawer.width <= 375);
  await page.getByRole('button',{name:'Close browser tools'}).tap();
  assert.equal(await page.locator('#prompt-panel').isHidden(), true);
  assert.equal(await page.getByText('Live browser view', { exact: true }).isVisible(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.getByRole('button', { name: 'Take over' }).tap();
  await page.getByText('Manual control', { exact: true }).waitFor();
  await page.getByText('Click inside the page to interact with it directly.', { exact: true }).waitFor();
  await page.getByLabel('Demo page').focus();
  await page.getByLabel('Demo page').press('Home');
  await page.getByLabel('Demo page').press('ArrowDown');
  await page.getByRole('button', { name: 'Open page', exact: true }).press('Enter');
  await page.waitForFunction(() => document.querySelector('#address').value.endsWith('/rules'));
  await page.getByText('Read page text', { exact: true }).press('Enter');
  await page.getByText('Creators must be 18 or older', { exact: false }).waitFor();
  const frame = page.getByRole('img', { name: /private Chromium session/ });
  const bounds = await frame.boundingBox();
  await frame.tap({ position: { x: bounds.width * 75 / 1140, y: bounds.height * 29 / 760 } });
  await page.waitForFunction(() => document.querySelector('#address').value === 'https://studio.waypoint.invalid/');
  await page.getByRole('button', { name: 'Go back', exact: true }).tap();
  await page.waitForFunction(() => document.querySelector('#address').value.endsWith('/rules'));
  await page.getByRole('button', { name: 'Go forward', exact: true }).tap();
  await page.waitForFunction(() => document.querySelector('#address').value === 'https://studio.waypoint.invalid/');
  const keyResponse = page.waitForResponse(response => response.request().postDataJSON()?.key === 'Tab');
  await page.getByRole('button', { name: 'Next field' }).tap();
  assert.equal((await keyResponse).status(), 200);
  await page.getByRole('button', { name: 'AI chat', exact: true }).click();
  await page.getByLabel('Run as browser task').check();
  await chatMessage.fill('Follow Overview and find Morning ridge');
  await sendMessage.click();
  await page.getByText(/Completed Follow “Overview” → Find “Morning ridge”/).waitFor();
  await page.getByLabel('Run as browser task').uncheck();
  const fakeKey = 'fixture-only';
  await page.route('**/api/groq', route => route.fulfill({json:['openai/gpt-oss-20b','openai/gpt-oss-120b']}));
  await page.route('**/api/chat', route => {
    const body = route.request().postDataJSON();
    return route.fulfill({json:{reply:body.groqKey === fakeKey ? 'Received '+body.model : 'Wrong key'}});
  });
  await page.locator('#groq-open').click();
  await page.locator('#groq-secret').fill(fakeKey);
  await page.locator('#groq-form .primary').click();
  for (const model of ['gpt-oss','gpt-oss-120b']) {
    await page.locator('#chat-model').selectOption(model);
    await chatMessage.fill('Testing '+model);
    await sendMessage.click();
    await page.getByText('Received '+model,{exact:true}).waitFor();
  }
  assert.ok(!await page.evaluate(key=>JSON.stringify([localStorage,sessionStorage]).includes(key),fakeKey));
  await page.getByRole('button', { name: 'End session' }).click();
  await page.getByText('Session ended.', { exact: true }).waitFor();
  assert.ok(!(await page.context().cookies()).some(cookie => cookie.name === grant.name));
  assert.equal(await page.evaluate(() => sessionStorage.getItem('waypoint-session')), null);
  await page.goto('http://127.0.0.1:' + app.address().port + '/#studio');
  await page.reload();
  await page.locator('#access').fill(ownerToken);
  await page.locator('#open').click();
  await page.locator('#studio[open] #destinations .destination').first().waitFor();
  await page.getByRole('button',{name:'Sign out',exact:true}).click();
  await page.waitForFunction(()=>!sessionStorage.getItem('waypoint-session'));
  assert.deepEqual(errors, []);
});


