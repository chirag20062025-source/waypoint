import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { unlink, rmdir, realpath, writeFile, rename, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const mime = new Map([['index.html','text/html'], ['style.css','text/css'], ['app.js','text/javascript']]);

export function extractProject(reply) {
  if (typeof reply !== 'string' || reply.length > 1000000) throw new Error('Project response exceeds the supported size.');
  const files = new Map();
  for (const block of reply.matchAll(/^```(html|css|javascript|js)[^\S\r\n]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gim)) {
    const name = {html:'index.html',css:'style.css',javascript:'app.js',js:'app.js'}[block[1].toLowerCase()];
    if (files.has(name)) throw new Error('Use one code block per project file.');
    files.set(name, block[2]);
  }
  if (!/<html[\s>]|<!doctype html>/i.test(files.get('index.html') || '')) throw new Error('A complete HTML document is required to run a website.');
  return files;
}

export async function startLocalProjects(directory) {
  const root = await realpath(directory);
  const pages = new Map();
  const server = createServer((req,res) => {
    if (req.headers.host !== '127.0.0.1:' + server.address().port) return res.writeHead(403).end();
    if (!['GET','HEAD'].includes(req.method)) return res.writeHead(405).end();
    const resource = pages.get(req.url);
    if (!resource) return res.writeHead(404).end();
    res.writeHead(200,{
      'content-type':resource.type+'; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff',
      'referrer-policy':'no-referrer','content-security-policy':"sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
    }).end(req.method === 'HEAD' ? undefined : resource.body);
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return {
    async run(reply) {
      const files = extractProject(reply);
      if (pages.size + files.size + 1 > 200) throw new Error('Reconnect your projects folder to start another preview.');
      const token = randomUUID();
      const prefix = '/project/'+token+'/';
      const project = join(root,'waypoint-'+token);
      const stage = await mkdtemp(join(root,'.waypoint-building-'));
      try {
        for (const [name,body] of files) await writeFile(join(stage,name),body,{flag:'wx'});
        await rename(stage,project);
      } catch (error) {
        for (const name of files.keys()) await unlink(join(stage,name)).catch(()=>{});
        await rmdir(stage).catch(()=>{});
        throw error;
      }
      for (const [name,body] of files) pages.set(prefix+name,{type:mime.get(name),body});
      pages.set(prefix,pages.get(prefix+'index.html'));
      return {folder:project,url:'http://127.0.0.1:'+server.address().port+prefix};
    },
    close() {server.closeAllConnections();server.close();}
  };
}

// The Windows browser owns this child process. Only its private stdin accepts new projects.
if(process.argv[2]==='--desktop'){
  const runner=await startLocalProjects(process.cwd());
  const input=createInterface({input:process.stdin,crlfDelay:Infinity});
  process.stdout.write(JSON.stringify({ready:true})+'\n');
  try{
    for await(const line of input){
      try{const {reply}=JSON.parse(line);process.stdout.write(JSON.stringify(await runner.run(reply))+'\n');}
      catch(error){process.stdout.write(JSON.stringify({error:error.message})+'\n');}
    }
  }finally{runner.close();}
}
