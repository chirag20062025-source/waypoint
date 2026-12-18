import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DEMO, WIDTH, HEIGHT, demoPage } from './pilot.mjs';
import { acceptsPublicUrl, parsePublicHosts, startPublicProxy } from './public-proxy.mjs';

export class Chromium {
  #pending = new Map();
  #incoming = Buffer.alloc(0);
  #id = 0;
  #active;
  #tabs = new Map();
  #opening;
  #closing;

  static async open(executable, profileParent = tmpdir(), { controlledWindowsFixture = false, publicHosts = new Set(), userPublicHosts = false } = {}) {
    if ((publicHosts.size || userPublicHosts) && controlledWindowsFixture) throw new Error('Public browsing requires sandboxed Chromium.');
    const profile = await mkdtemp(join(resolve(profileParent), 'waypoint-'));
    const useSocket = process.platform === 'win32';
    let browser;
    const sessionHosts = new Set(publicHosts);
    const proxy = sessionHosts.size || userPublicHosts ? await startPublicProxy(sessionHosts, () => browser?.publicMode).catch(async error => {
      await rm(profile, { recursive: true, force: true });
      throw error;
    }) : null;
    const args = [
      '--headless=new', useSocket ? '--remote-debugging-port=0' : '--remote-debugging-pipe',
      '--no-first-run', '--no-default-browser-check',
      '--disable-gpu', '--disable-software-rasterizer',
      ...(useSocket ? ['--in-process-gpu'] : []),
      ...(useSocket && controlledWindowsFixture ? ['--no-sandbox'] : []),
      '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-quic',
      '--disable-default-apps', '--disable-extensions',
      '--proxy-server=http://127.0.0.1:' + (proxy?.port || 1), '--proxy-bypass-list=<-loopback>',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--user-data-dir=' + profile, 'about:blank'
    ];
    const child = spawn(executable, args, {
      windowsHide: true, stdio: ['ignore', 'ignore', !publicHosts.size && process.env.WAYPOINT_CHROME_DEBUG === '1' ? 'inherit' : 'ignore', 'pipe', 'pipe'],
      env: Object.fromEntries([
        'SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'HOME', 'LANG', 'USERPROFILE',
        'LOCALAPPDATA', 'APPDATA', 'PROGRAMDATA', 'COMSPEC', 'SystemDrive'
      ].filter(key => process.env[key]).map(key => [key, process.env[key]]))
    });
    browser = new Chromium(child, profile, sessionHosts, proxy);
    browser.userPublicHosts = userPublicHosts;
    try {
      if (useSocket) await browser.connectSocket();
      await browser.initialize();
      return browser;
    } catch (cause) {
      await browser.close();
      throw new Error('Chromium could not launch. Check the executable and sandbox support.', { cause });
    }
  }

  constructor(child, profile, publicHosts, proxy) {
    this.child = child;
    this.profile = profile;
    this.publicHosts = publicHosts;
    this.publicMode = false;
    this.proxy = proxy;
    this.exited = new Promise(resolve => child.once('close', resolve));
    child.on('error', () => this.fail());
    child.on('close', () => {
      this.fail();
      this.proxy?.close();
    });
    child.stdio[3].on('error', () => this.fail());
    child.stdio[4].on('error', () => this.fail());
    child.stdio[4].on('data', data => this.receive(data));
  }

  async connectSocket() {
    const discovery = join(this.profile, 'DevToolsActivePort');
    let port, path;
    for (let attempt = 0; attempt < 60 && !this.closed; attempt++) {
      const descriptor = await readFile(discovery, 'utf8').catch(() => '');
      [port, path] = descriptor.trim().split(/\s+/);
      if (/^\d+$/.test(port) && /^\/devtools\/browser\/[a-f0-9-]+$/.test(path)) break;
      await delay(100);
    }
    if (!/^\d+$/.test(port) || !/^\/devtools\/browser\/[a-f0-9-]+$/.test(path)) {
      throw new Error('No loopback DevTools endpoint.');
    }
    this.socket = new WebSocket('ws://127.0.0.1:' + port + path);
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('Could not reach loopback DevTools.')), 3000);
      this.socket.addEventListener('open', () => { clearTimeout(deadline); resolve(); }, { once: true });
      this.socket.addEventListener('error', () => { clearTimeout(deadline); reject(new Error('Loopback DevTools connection failed.')); }, { once: true });
    });
    this.socket.addEventListener('message', event => this.receive(Buffer.from(event.data + '\0')));
    this.socket.addEventListener('close', () => this.fail());
  }

  fail() {
    this.closed = true;
    for (const pending of this.#pending.values()) pending.reject(new Error('Browser disconnected.'));
    this.#pending.clear();
  }

  command(method, params = {}, sessionId) {
    if (this.closed) return Promise.reject(new Error('Browser disconnected.'));
    const id = ++this.#id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error('Browser operation timed out: ' + method));
      }, 7000);
      this.#pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); }
      });
      const message = JSON.stringify({ id, method, params, sessionId });
      if (this.socket) this.socket.send(message);
      else this.child.stdio[3].write(message + '\0');
    });
  }

  receive(data) {
    this.#incoming = Buffer.concat([this.#incoming, data]);
    let end;
    while ((end = this.#incoming.indexOf(0)) >= 0) {
      const message = JSON.parse(this.#incoming.subarray(0, end));
      this.#incoming = this.#incoming.subarray(end + 1);
      const pending = this.#pending.get(message.id);
      if (pending) {
        this.#pending.delete(message.id);
        if (message.error) pending.reject(new Error('Chromium rejected a browser operation.'));
        else pending.resolve(message.result);
      }
      if (message.method === 'Fetch.requestPaused') {
        this.serve(message.params, message.sessionId).catch(() => {});
      }
      if (message.method === 'Page.frameNavigated' && !message.params.frame.parentId) {
        const tab = this.#tabs.get(message.sessionId);
        if (tab) tab.url = message.params.frame.url;
        if (message.sessionId === this.#active) this.url = message.params.frame.url;
      }
      if (message.method === 'Page.javascriptDialogOpening') {
        this.command('Page.handleJavaScriptDialog', { accept: false }, message.sessionId).catch(() => {});
      }
      if (message.method === 'Target.targetCreated') {
        const { type, targetId } = message.params.targetInfo;
        if (type === 'page' && ![...this.#tabs.values()].some(tab => tab.targetId === targetId)) {
          if (this.#opening) this.#opening.push(targetId);
          else this.command('Target.closeTarget', { targetId }).catch(() => {});
        }
      }
    }
    if (this.#incoming.length > 8000000) this.child.kill();
  }

  async initialize() {
    const { targetInfos } = await this.command('Target.getTargets');
    const existing = targetInfos.find(info => info.type === 'page');
    this.targetId = existing?.targetId || (await this.command('Target.createTarget', { url: 'about:blank' })).targetId;
    const { sessionId } = await this.command('Target.attachToTarget', { targetId: this.targetId, flatten: true });
    this.#active = sessionId;
    this.#tabs.set(sessionId, { targetId: this.targetId, url: 'about:blank' });
    await this.command('Browser.setDownloadBehavior', { behavior: 'deny' });
    await this.command('Target.setDiscoverTargets', { discover: true });
    await this.configureTab();
  }

  async configureTab() {
    await this.page('Page.enable');
    await this.page('Network.enable');
    await this.page('Network.setBypassServiceWorker', { bypass: true });
    await this.page('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await this.page('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await this.navigate(DEMO + '/newtab');
  }

  tabs() {
    return [...this.#tabs].map(([id, tab]) => ({
      id, active: id === this.#active, label: this.labelForTab(tab.url)
    }));
  }

  labelForTab(raw) {
    if (raw === DEMO + '/newtab') return 'New tab';
    try { return new URL(raw).origin === DEMO ? 'Studio' : new URL(raw).hostname || 'New tab'; }
    catch { return 'New tab'; }
  }

  async activateTab(id) {
    const tab = this.#tabs.get(id);
    if (!tab) throw new Error('Unknown tab.');
    await this.command('Target.activateTarget', { targetId: tab.targetId });
    this.#active = id;
    this.targetId = tab.targetId;
    this.url = tab.url;
  }

  async newTab() {
    if (this.#tabs.size >= 3) throw new Error('Close a tab first.');
    const previous = this.#active;
    this.#opening = [];
    let targetId, id;
    try {
      ({ targetId } = await this.command('Target.createTarget', { url: 'about:blank' }));
      ({ sessionId: id } = await this.command('Target.attachToTarget', { targetId, flatten: true }));
      this.#tabs.set(id, { targetId, url: 'about:blank' });
      await this.activateTab(id);
      await this.configureTab();
    } catch (error) {
      this.#tabs.delete(id);
      if (targetId) await this.command('Target.closeTarget', { targetId }).catch(() => {});
      await this.activateTab(previous);
      throw error;
    } finally {
      for (const unwanted of this.#opening.filter(candidate => candidate !== targetId)) {
        this.command('Target.closeTarget', { targetId: unwanted }).catch(() => {});
      }
      this.#opening = undefined;
    }
  }

  async closeTab() {
    if (this.#tabs.size < 2) throw new Error('The last tab is still open.');
    const old = this.#active;
    const targetId = this.targetId;
    await this.activateTab([...this.#tabs.keys()].find(id => id !== old));
    await this.command('Target.closeTarget', { targetId });
    this.#tabs.delete(old);
  }

  page(method, params = {}) {
    return this.command(method, params, this.#active);
  }

  async serve({ request, requestId, resourceType }, sessionId) {
    const url = new URL(request.url);
    if (this.publicMode && acceptsPublicUrl(url, this.publicHosts)) {
      await this.command('Fetch.continueRequest', { requestId }, sessionId);
      return;
    }
    const body = url.origin === DEMO && !url.search && request.method === 'GET' && resourceType === 'Document' && demoPage(url.pathname);
    if (!body) {
      await this.command('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sessionId);
      return;
    }
    await this.command('Fetch.fulfillRequest', {
      requestId, responseCode: 200, body: Buffer.from(body).toString('base64'),
      responseHeaders: [
        { name: 'Content-Type', value: 'text/html; charset=utf-8' },
        { name: 'Content-Security-Policy', value: "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'" }
      ]
    }, sessionId);
  }

  allowsPublicPage(raw) {
    try { return acceptsPublicUrl(new URL(raw), this.publicHosts); }
    catch { return false; }
  }

  allowTypedPublicPage(raw) {
    if (!this.userPublicHosts || this.publicHosts.size >= 40) return false;
    try {
      const url = new URL(raw);
      const destination = parsePublicHosts(url.hostname);
      if (!acceptsPublicUrl(url, destination)) return false;
      if (url.hostname === 'chatgpt.com') {
        const needed = new Set([...this.publicHosts, url.hostname, 'challenges.cloudflare.com']);
        if (needed.size > 40) return false;
        this.publicHosts.add('challenges.cloudflare.com');
      }
      this.publicHosts.add(url.hostname);
      return true;
    } catch { return false; }
  }

  async navigatePublic(raw) {
    if (!this.allowsPublicPage(raw)) throw new Error('Choose an approved HTTPS website.');
    const target = new URL(raw);
    // Google's manual verification page loads its script and frame from separate hosts.
    if (this.userPublicHosts && target.hostname === 'www.google.com') {
      const required = ['www.gstatic.com', 'recaptcha.google.com'];
      if (new Set([...this.publicHosts, ...required]).size <= 40) {
        for (const host of required) this.publicHosts.add(host);
      }
    }
    // DuckDuckGo redirects between its HTML search and main site.
    if (this.userPublicHosts && ['duckduckgo.com', 'html.duckduckgo.com'].includes(target.hostname)) {
      const other = target.hostname === 'duckduckgo.com' ? 'html.duckduckgo.com' : 'duckduckgo.com';
      if (!this.publicHosts.has(other) && this.publicHosts.size < 40) this.publicHosts.add(other);
    }
    this.publicMode = true;
    const result = await this.page('Page.navigate', { url: target.href });
    if (result.errorText || result.isDownload) throw new Error('The public page did not load.');
  }

  displayUrl() {
    if (this.url?.startsWith(DEMO + '/')) return this.url;
    try {
      const url = new URL(this.url);
      return acceptsPublicUrl(url, this.publicHosts) ? url.origin : '';
    } catch { return ''; }
  }

  async navigate(raw) {
    const url = new URL(raw, DEMO);
    if (url.origin !== DEMO || url.username || url.password || url.search || url.hash || !demoPage(url.pathname)) {
      throw new Error('This pilot accepts only the four controlled demo pages.');
    }
    const result = await this.page('Page.navigate', { url: url.href });
    if (result.errorText) throw new Error('Navigation was blocked.');
    const ready = JSON.stringify(url.href);
    for (let attempt = 0; attempt < 30; attempt++) {
      const page = await this.page('Runtime.evaluate', {
        expression: 'location.href === ' + ready + ' && document.readyState !== "loading"',
        returnByValue: true
      }).catch(() => null);
      if (page?.result?.value === true) return;
      await delay(40);
    }
    throw new Error('The demo page did not finish loading.');
  }

  async navigateHistory(offset) {
    const { currentIndex, entries } = await this.page('Page.getNavigationHistory');
    const entry = entries[currentIndex + offset];
    if (!entry) return false;
    const url = new URL(entry.url);
    const allowedDemo = url.origin === DEMO && !url.search && demoPage(url.pathname);
    if (!allowedDemo && !(this.publicMode && acceptsPublicUrl(url, this.publicHosts))) return false;
    await this.page('Page.navigateToHistoryEntry', { entryId: entry.id });
    return true;
  }

  async sourceRows() {
    const { result } = await this.page('Runtime.evaluate', {
      expression: 'Array.from(document.querySelectorAll("main li"), node => node.textContent)',
      returnByValue: true
    });
    return result.value;
  }

  async frame() {
    const { data } = await this.page('Page.captureScreenshot', { format: 'jpeg', quality: 62, captureBeyondViewport: false });
    return Buffer.from(data, 'base64');
  }

  async click(x, y) {
    if (![x, y].every(Number.isFinite) || x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) throw new Error('Click is outside the viewport.');
    await this.page('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.page('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }

  async scroll(dy) {
    if (!Number.isFinite(dy) || Math.abs(dy) > 960) throw new Error('Invalid scroll amount.');
    await this.page('Input.dispatchMouseEvent', { type: 'mouseWheel', x: WIDTH / 2, y: HEIGHT / 2, deltaX: 0, deltaY: dy });
  }

  async key(key) {
    const codes = { Enter: 13, Backspace: 8, Tab: 9, Escape: 27, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 };
    if (!Object.hasOwn(codes, key)) throw new Error('Unsupported key.');
    const event = { key, windowsVirtualKeyCode: codes[key] };
    await this.page('Input.dispatchKeyEvent', { ...event, type: 'keyDown' });
    await this.page('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
  }

  close() {
    this.#closing ??= (async () => {
      if (!this.closed) this.command('Browser.close').catch(() => {});
      const force = setTimeout(() => this.child.kill(), 1500);
      await this.exited;
      clearTimeout(force);
      await rm(this.profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    })();
    return this.#closing;
  }
}

