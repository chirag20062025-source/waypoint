import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readdir, realpath, readFile, writeFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';

export async function watchProjects(workspace, onProject) {
  const projectName = /^waypoint-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  const existing = new Set(await readdir(workspace));
  const previews = new Map();
  const server = createServer(async (req, res) => {
    if (req.headers.host !== '127.0.0.1:' + server.address().port) return res.writeHead(403).end();
    if (!['GET','HEAD'].includes(req.method)) return res.writeHead(405).end();
    const file = previews.get(req.url);
    if (!file) return res.writeHead(404).end();
    try {
      if (await realpath(file) !== file) return res.writeHead(403).end();
      const html = await readFile(file);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
      }).end(req.method === 'HEAD' ? undefined : html);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok,no) => { server.once('error',no); server.listen(0,'127.0.0.1',ok); });
  console.log('Watching ' + workspace + ' for new Waypoint websites. Press Ctrl+C to disconnect.');
  let polling = false;
  setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      for (const entry of await readdir(workspace, { withFileTypes: true })) {
        if (!projectName.test(entry.name) || !entry.isDirectory() || existing.has(entry.name)) continue;
        const dir = join(workspace, entry.name);
        const file = join(dir, 'index.html');
        if (await realpath(file).catch(() => '') !== file) continue;
        const stat = await lstat(file);
        if (!stat.isFile() || !stat.size || stat.size > 1024 * 1024) continue;
        const path = '/project/' + randomUUID() + '/';
        const url = 'http://127.0.0.1:' + server.address().port + path;
        try {
          await writeFile(join(dir, 'waypoint-preview.json'), JSON.stringify({ url }), { flag: 'wx' });
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          existing.add(entry.name);
          continue;
        }
        previews.set(path, file);
        existing.add(entry.name);
        console.log('Preview ' + url);
        if (onProject) await onProject(dir, url);
      }
    } catch (error) {
      if (!['ENOENT','EEXIST'].includes(error.code)) console.error('Project scan: ' + error.message);
    } finally { polling = false; }
  }, 700);
}

