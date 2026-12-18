import { createServer } from 'node:http';
import { access, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { watchProjects } from './watch-projects.mjs';

const { values: options } = parseArgs({
  options: {
    workspace: { type: 'string' },
    watch: { type: 'boolean' },
    name: { type: 'string' },
    description: { type: 'string', default: 'Your website starts here.' },
    'open-code': { type: 'boolean' },
    'open-preview': { type: 'boolean' }
  }
});

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

async function openInCode(directory) {
  const installRoots = [
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'),
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)']
  ].filter(Boolean);
  for (const root of installRoots) {
    const executable = join(root, 'Microsoft VS Code', 'Code.exe');
    try {
      await access(executable);
    } catch {
      continue;
    }
    const editor = spawn(executable, ['--new-window', directory], { stdio: 'ignore' });
    editor.on('error', (error) => console.error(`Could not open VS Code. ${error.message}`));
    editor.unref();
    return;
  }
  console.error('VS Code was not found in the standard Windows install locations.');
}

try {
  if (options.watch) {
    if (!options.workspace) throw new Error('Choose the folder to watch with --workspace.');
    await watchProjects(await realpath(resolve(options.workspace)), async (directory, url) => {
      if (options['open-preview'] && process.platform === 'win32') {
        const explorer = join(process.env.SystemRoot, 'explorer.exe');
        const app = spawn(explorer, [url], { stdio: 'ignore', windowsHide: true });
        app.on('error', () => console.error('Open the printed preview link in your browser.'));
        app.unref();
      }
      if (options['open-code']) await openInCode(directory);
    });
  } else {
  const title = options.name?.trim();
  const slug = title?.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!options.workspace || !slug || slug.length > 60 || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(slug)) {
    throw new Error('Choose an existing workspace with --workspace and a project name of up to 60 letters or numbers with --name.');
  }
  const workspace = await realpath(resolve(options.workspace));
  const directory = join(workspace, slug);
  const safeTitle = escapeHtml(title);
  const description = escapeHtml(options.description);
  const pages = new Map([
    ['/', {
      filename: 'index.html',
      type: 'text/html; charset=utf-8',
      body: `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safeTitle}</title>
<link rel="stylesheet" href="/style.css">
<main>
  <h1>${safeTitle}</h1>
  <p>${description}</p>
</main>
</html>
`
    }],
    ['/style.css', {
      filename: 'style.css',
      type: 'text/css; charset=utf-8',
      body: `body { margin: 0; background: #f3f5fa; color: #202638; font: 1rem/1.6 system-ui, sans-serif; }
main { max-width: 40rem; margin: 12vh auto; padding: 1.5rem; }
h1 { font-size: clamp(2rem, 8vw, 4rem); line-height: 1.1; margin: 0 0 1rem; }
`
    }]
  ]);

  await mkdir(directory);
  for (const page of pages.values()) {
    await writeFile(join(directory, page.filename), page.body, { flag: 'wx' });
  }

  const server = createServer(async (request, response) => {
    if (request.headers.host !== `127.0.0.1:${server.address().port}`) {
      response.writeHead(403).end();
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const page = pages.get(request.url === '/index.html' ? '/' : request.url);
    if (!page) {
      response.writeHead(404).end();
      return;
    }
    try {
      const file = join(directory, page.filename);
      if (await realpath(file) !== file) {
        response.writeHead(404).end();
        return;
      }
      const body = await readFile(file);
      response.writeHead(200, {
        'Content-Type': page.type,
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'"
      }).end(request.method === 'HEAD' ? undefined : body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((ready, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', ready);
  });
  console.log(`Created ${directory}`);
  console.log(`Preview http://127.0.0.1:${server.address().port}/`);
  if (options['open-code']) await openInCode(directory);
  }
} catch (error) {
  console.error(error.code === 'EEXIST' ? 'The project already exists. Choose another name.' : error.message);
  process.exitCode = 1;
}

