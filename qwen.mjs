import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { createServer } from 'node:net';

// The managed Linux image and the optional Windows runtime use the same GGUF.
// The chat endpoint serializes requests. Release memory after every reply.
export async function bundledQwen(messages, signal) {
  const key = randomBytes(32).toString('hex');
  const win=process.platform==='win32';
  const folder=win?process.env.WAYPOINT_LOCAL_ENGINE:'/opt/qwen';
  const probe=createServer();
  await new Promise((resolve,reject)=>probe.once('error',reject).listen(0,'127.0.0.1',resolve));
  const port=String(probe.address().port);
  await new Promise(resolve=>probe.close(resolve));
  const origin = 'http://127.0.0.1:'+port;
  const engine = spawn(join(folder,win?'llama-server.exe':'llama-server'), [
    '-m', join(folder,'model.gguf'), '--alias', 'qwen-small', '--no-ui',
    '--host', '127.0.0.1', '--port', port, '--no-warmup',
    '-np', '1', '-c', '4096', '-t', '2', '-b', '128', '--cache-ram', '0'
  ], {
    env: { ...(win?{SystemRoot:process.env.SystemRoot, TEMP:process.env.TEMP, TMP:process.env.TMP}:{LD_LIBRARY_PATH: folder}), LLAMA_API_KEY: key },
    windowsHide:true,
    stdio: 'ignore'
  });
  const closed = new Promise(resolve => engine.once('close', resolve));
  let failed = false;
  engine.once('error', () => { failed = true; });
  try {
    const headers = { authorization: 'Bearer ' + key, 'content-type': 'application/json' };
    while (true) {
      signal.throwIfAborted();
      if (failed || engine.exitCode !== null || engine.signalCode) throw new Error('Qwen startup failed');
      const health = await fetch(origin + '/health', { headers, signal, redirect: 'error' }).catch(() => null);
      await health?.body?.cancel();
      if (health?.ok) break;
      await delay(150, undefined, { signal });
    }
    const response = await fetch(origin + '/v1/chat/completions', {
      method: 'POST', signal, redirect: 'error', headers,
      body: JSON.stringify({ model: 'qwen-small', messages, max_tokens: 768, temperature: 0.3 })
    });
    const body = await response.arrayBuffer();
    return new Response(body, { status: response.status });
  } finally {
    engine.kill('SIGKILL');
    await closed;
  }
}
