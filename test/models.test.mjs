import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, browserPlan, catalog, modelOptions, plan } from '../models.mjs';

test('Groq routes use the explicit Groq credential only at the documented Groq endpoint', async () => {
  const env = { GROQ_API_KEY: 'test-groq', GPT_OSS_BASE_URL: 'https://openrouter.ai/api/v1', GPT_OSS_API_KEY: 'other-key' };
  for (const [alias, id] of [['gpt-oss','openai/gpt-oss-20b'],['gpt-oss-120b','openai/gpt-oss-120b'],['qwen-27b','qwen/qwen3.8-27b']]) {
    await answer(alias, [{role:'user',content:'Hello'}], new AbortController().signal, env, async (url, options) => {
      assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
      assert.equal(options.headers.authorization, 'Bearer test-groq');
      assert.equal(JSON.parse(options.body).model, id);
      return Response.json({choices:[{message:{content:'Hello'}}]});
    });
  }
});

test('browser plans reject invented destinations, absent link labels and operations outside the action set', async () => {
  const task = 'Open SITE_1 and find Sample';
  const parse = steps => browserPlan('nemotron', task, new AbortController().signal, async () => JSON.stringify(steps));
  const valid = [{op:'visit',value:'SITE_1'}, {op:'find',value:'Sample'}];
  assert.deepEqual(await parse(valid), valid);
  for (const step of [{op:'type',value:'Sample'},{op:'visit',value:'SITE_2'},{op:'follow',value:'Manage account'},{op:'reload',code:'extra'}]) {
    await assert.rejects(parse([step]), /manual control/);
  }
});

test('conversation forwards the selected model and message context without adding browser tools', async () => {
  const env = { NEMOTRON_BASE_URL: 'https://router.invalid/v1', NEMOTRON_MODEL: 'fixture/chat', NEMOTRON_API_KEY: 'fixture-key' };
  const messages = [{ role: 'user', content: 'Name it Moss Atlas.' }, { role: 'assistant', content: 'Done.' }, { role: 'user', content: 'What name?' }];
  const result = await answer('nemotron', messages, new AbortController().signal, env, async (url, options) => {
    assert.equal(url, 'https://router.invalid/v1/chat/completions');
    assert.equal(options.headers.authorization, 'Bearer fixture-key');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'fixture/chat');
    assert.deepEqual(body.messages.slice(1), messages);
    assert.equal(body.tools, undefined);
    return Response.json({ choices: [{ message: { content: 'Moss Atlas' } }] });
  });
  assert.equal(result, 'Moss Atlas');
});

test('model routes use the requested provider ID and common tool schema', async () => {
  const env = { MODEL_BASE_URL: 'https://router.invalid/v1', MODEL_API_KEY: 'fixture-key' };
  for (const model of catalog) env[model.env + '_MODEL'] = 'fixture/' + model.id;
  assert.equal(modelOptions({}).filter(model => model.status === 'Setup required').length, catalog.length);
  for (const model of catalog) {
    assert.equal(modelOptions(env).find(option => option.id === model.id).status, 'Configured · unverified');
    for (const intent of ['eligibility', 'clips']) {
      let called = 0;
      const result = await plan(model.id, intent, new AbortController().signal, env, async (url, options) => {
        called++;
        assert.equal(url, 'https://router.invalid/v1/chat/completions');
        assert.equal(options.headers.authorization, 'Bearer fixture-key');
        assert.equal(options.redirect, 'error');
        const body = JSON.parse(options.body);
        assert.equal(body.model, 'fixture/' + model.id);
        assert.equal(body.tools.length, 2);
        return reply('open_' + intent);
      });
      assert.deepEqual(result, { action: intent, note: 'Fixture draft.' });
      assert.equal(called, 1);
    }
  }
});

test('missing routes, wrong tools and injected arguments fail closed', async () => {
  const signal = new AbortController().signal;
  const env = { MODEL_BASE_URL: 'https://router.invalid/v1', MODEL_API_KEY: 'fixture-key', GPT_OSS_MODEL: 'fixture/gpt' };
  await assert.rejects(plan('gpt-oss', 'clips', signal, {}, async () => assert.fail('No network request expected')), /configured endpoint/);
  await assert.rejects(plan('gpt-oss', 'clips', signal, env, async () => reply('open_eligibility')), /expected pilot action/);
  await assert.rejects(plan('gpt-oss', 'clips', signal, env, async () => reply('open_clips', '{"note":"Fixture draft.","url":"https://unapproved.invalid"}')), /invalid pilot arguments/);
  assert.deepEqual(await plan('demo', 'clips', signal, {}, async () => assert.fail('Fixture must run offline')), { action: 'clips' });
});

function reply(name, args = '{"note":"Fixture draft."}') {
  return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name, arguments: args } }] } }] });
}

test('provider failures expose a status without returning the upstream response', async () => {
  const env = { MODEL_BASE_URL: 'https://router.invalid/v1', MODEL_API_KEY: 'fixture-key', GPT_OSS_MODEL: 'fixture/gpt' };
  await assert.rejects(
    plan('gpt-oss', 'eligibility', new AbortController().signal, env, async () =>
      Response.json({ error: 'private upstream detail' }, { status: 429 })),
    { message: 'The model provider returned HTTP 429.' }
  );
});

test('the existing OpenRouter key is shared only with a free route on the same endpoint', () => {
  const base = 'https://openrouter.ai/api/v1';
  const env = {
    GPT_OSS_API_KEY: 'fixture-key', GPT_OSS_BASE_URL: base, GPT_OSS_MODEL: 'openai/gpt-oss-20b:free',
    GEMMA_BASE_URL: base, GEMMA_MODEL: 'google/gemma-4-26b-a4b-it:free'
  };
  const status = config => modelOptions(config).find(model => model.id === 'gemma').status;
  assert.equal(status(env), 'Configured · unverified');
  assert.equal(status({ ...env, GEMMA_BASE_URL: 'https://example.com/v1' }), 'Setup required');
  assert.equal(status({ ...env, GEMMA_MODEL: 'google/gemma-4-26b-a4b-it' }), 'Setup required');
});
