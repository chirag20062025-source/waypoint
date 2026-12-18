import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { extractProject,startLocalProjects } from '../local-projects.mjs';

test('local websites run on loopback with separate HTML, CSS and JavaScript',async t=>{
  const root=await mkdtemp(join(tmpdir(),'waypoint-test-'));
  const runner=await startLocalProjects(root);
  t.after(async()=>{runner.close();await rm(root,{recursive:true,force:true})});
  const reply=['```html','<!doctype html><html><script src="app.js"></script></html>','```','```css','body{color:green}','```','```js','document.title="ready"','```'].join('\n');
  const project=await runner.run(reply);
  const url=new URL(project.url);
  assert.equal(url.hostname,'127.0.0.1');
  assert.match(await(await fetch(url)).text(),/<!doctype html>/);
  for(const name of ['style.css','app.js'])assert.equal(await(await fetch(new URL(name,url))).text(),await readFile(join(project.folder,name),'utf8'));
  assert.equal((await fetch(new URL('private.txt',url))).status,404);
  assert.equal((await fetch(url,{method:'POST'})).status,405);
  assert.throws(()=>extractProject('```sh\necho text\n```'),/HTML/);
});
