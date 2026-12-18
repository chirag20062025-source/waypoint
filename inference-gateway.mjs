import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';

// The cloud box exposes only chat completions. Management stays on loopback.
const token = readFileSync(process.env.INFERENCE_KEY_FILE, 'utf8').trim();
if (token.length < 32) throw new Error('Configure the private inference key.');
const expected = Buffer.from('Bearer ' + token);
const allowed = new Set(['qwen-small', 'deepseek-distill', 'glm-edge', 'ministral-3b']);
let busy = false;
createServer(async (req, res) => {
  const fail = status => res.writeHead(status).end();
  if (req.url !== '/v1/chat/completions' || req.method !== 'POST') return fail(404);
  const supplied = Buffer.from(req.headers.authorization || '');
  if (supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) return fail(401);
  if (busy) return fail(429);
  busy = true;
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  try {
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > 65536) return fail(413);
      chunks.push(chunk);
    }
    const input = JSON.parse(Buffer.concat(chunks).toString());
    if (!allowed.has(input.model) || !Array.isArray(input.messages) || input.messages.length > 20) return fail(400);
    if (!input.messages.every(m => ['system','user','assistant'].includes(m?.role) && typeof m.content === 'string')) return fail(400);
    const messages = input.messages.map(({role,content}) => ({role,content}));
    const response = await fetch('http://127.0.0.1:8181/v1/chat/completions', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      // Keep CPU generation within the gateway deadline, including cold model loads.
      body: JSON.stringify({ model: input.model, messages, max_tokens: input.model === 'ministral-3b' ? 160 : 512, temperature: 0.3, reasoning_budget: 0 }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(43000)])
    });
    if (!response.ok) return fail(response.status);
    const data = await response.json();
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) return fail(502);
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control':'no-store' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
  } catch (error) {
    if (!res.destroyed) fail(error instanceof SyntaxError ? 400 : 503);
  } finally { busy = false; }
}).listen(8080, '0.0.0.0');

