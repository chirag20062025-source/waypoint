import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect, createServer } from 'node:net';
import test from 'node:test';
import { Chromium } from '../chromium.mjs';
import { DEMO } from '../pilot.mjs';
import { acceptsPublicUrl, parsePublicHosts, publicAddress, startPublicProxy } from '../public-proxy.mjs';
import { createApp } from '../server.mjs';

test('the address bar can approve an exact public host for one session', () => {
  const engine = { userPublicHosts: true, publicHosts: new Set(['example.com']) };
  const approve = url => Chromium.prototype.allowTypedPublicPage.call(engine, url);
  for (const url of ['http://www.wikipedia.org', 'https://localhost', 'https://10.0.0.1', 'https://169.254.169.254',
    'https://printer.local', 'https://www.wikipedia.org:444', 'https://person@www.wikipedia.org']) {
    assert.equal(approve(url), false);
  }
  assert.equal(approve('https://www.wikipedia.org/search?q=accessibility'), true);
  assert.deepEqual([...engine.publicHosts], ['example.com', 'www.wikipedia.org']);
  assert.equal(acceptsPublicUrl(new URL('https://sub.www.wikipedia.org/'), engine.publicHosts), false);
});

test('public egress admits exact DNS names and rejects private, special-use and mixed DNS results', () => {
  const approved = parsePublicHosts('sandbox.example.com, SANDBOX.EXAMPLE.COM');
  assert.deepEqual([...approved], ['sandbox.example.com']);
  for (const bad of ['*.example.com', 'localhost', 'home.local', '10.1.1.1', '127.1', 'http://example.com', 'ab.cd:443']) {
    assert.throws(() => parsePublicHosts(bad), /exact public DNS/);
  }
  assert.equal(acceptsPublicUrl(new URL('https://sandbox.example.com/path'), approved), true);
  for (const bad of ['http://sandbox.example.com', 'https://evil.sandbox.example.com', 'https://sandbox.example.com:444', 'https://user@sandbox.example.com']) {
    assert.equal(acceptsPublicUrl(new URL(bad), approved), false);
  }
  for (const address of ['127.0.0.1', '169.254.169.254', '168.63.129.16', '169.254.170.2', '100.100.100.200', '192.168.1.1', '172.16.0.1', '10.0.0.1', '224.1.0.1', '::ffff:127.0.0.1', '2001:db8::1']) {
    assert.equal(publicAddress(['93.184.216.34', address]), null);
  }
  assert.equal(publicAddress(['93.184.216.34']), '93.184.216.34');
});

test('the CONNECT proxy opens only an approved, active and DNS-pinned tunnel', async t => {
  const backend = createServer(socket => socket.on('data', data => socket.write(data)));
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  t.after(() => backend.close());

  let active = false;
  let address = '127.0.0.1';
  const dialed = [];
  const proxy = await startPublicProxy(new Set(['sandbox.example.com']), () => active, {
    resolver: { resolve4: async name => {
      assert.equal(name, 'sandbox.example.com');
      return [address];
    } },
    dial: ip => {
      dialed.push(ip);
      return connect({ port: backend.address().port, host: '127.0.0.1' });
    }
  });
  t.after(() => proxy.close());

  async function tunnel(authority) {
    const socket = connect({ port: proxy.port, host: '127.0.0.1' });
    await once(socket, 'connect');
    const reply = once(socket, 'data');
    socket.write('CONNECT ' + authority + ' HTTP/1.1\r\nHost: ' + authority + '\r\n\r\n');
    const [head] = await reply;
    return { socket, head: head.toString() };
  }

  const denied = async authority => {
    const { socket, head } = await tunnel(authority);
    socket.destroy();
    assert.match(head, /^HTTP\/1.1 403/);
  };
  await denied('sandbox.example.com:443');
  active = true;
  await denied('sub.sandbox.example.com:443');
  await denied('sandbox.example.com:80');
  await denied('sandbox.example.com:443'); // DNS resolved to a private address.
  assert.deepEqual(dialed, []);

  address = '93.184.216.34';
  const { socket, head } = await tunnel('sandbox.example.com:443');
  t.after(() => socket.destroy());
  assert.match(head, /^HTTP\/1.1 200/);
  const echoed = once(socket, 'data');
  socket.write('controlled tunnel fixture');
  assert.equal((await echoed)[0].toString(), 'controlled tunnel fixture');
  assert.deepEqual(dialed, [address]);
});

test('a public session stays manual and strips private paths and form data from its history', async t => {
  const engine = {
    url: DEMO + '/',
    publicMode: false,
    publicHosts: new Set(['sandbox.example.com']),
    displayUrl: Chromium.prototype.displayUrl,
    allowsPublicPage: Chromium.prototype.allowsPublicPage,
    navigatePublic: Chromium.prototype.navigatePublic,
    page: async (name, params) => {
      if (name === 'Page.navigate') engine.url = params.url;
      return {};
    },
    navigate: async path => { engine.url = new URL(path, DEMO).href; },
    close: async () => {}
  };
  const key = 'controlled-waypoint-test-key';
  const app = createApp({ ownerToken: key, launcher: async () => engine });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => app.close());
  const base = 'http://127.0.0.1:' + app.address().port;
  const headers = { authorization: 'Bearer ' + key, 'content-type': 'application/json' };
  const initial = await (await fetch(base + '/api/session', { method: 'POST', headers })).json();
  const path = base + '/api/session/' + initial.id + '/control';
  const send = (op, body = {}) => fetch(path, { method: 'POST', headers, body: JSON.stringify({ op, ...body }) });
  const url = 'https://sandbox.example.com/callback?code=private-fixture-code';
  assert.equal((await send('navigate', { url })).status, 400);
  await send('takeover');
  const visited = await (await send('navigate', { url })).json();
  assert.equal(visited.publicMode, true);
  assert.equal(visited.url, 'https://sandbox.example.com');
  assert.equal(visited.pageText, null);
  assert.doesNotMatch(JSON.stringify(visited), /private-fixture-code/);
  const typed = await (await send('type', { text: 'private-fixture-text' })).json();
  assert.doesNotMatch(JSON.stringify(typed), /private-fixture-text/);
  assert.equal((await send('release')).status, 400);
  assert.equal((await send('run', { prompt: 'Check campaign eligibility', model: 'demo' })).status, 400);
  assert.equal((await (await send('navigate', { url: '/rules' })).json()).publicMode, true);
  assert.equal((await send('release')).status, 400);
});
