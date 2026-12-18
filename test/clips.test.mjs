import assert from 'node:assert/strict';
import test from 'node:test';
import { bestStart, discoverClips } from '../clips.mjs';

test('selects sustained motion, allowing a short source', () => {
  assert.equal(bestStart([0,0,0,4,8,8,4,0], 2), 1.5);
  assert.equal(bestStart([1,2], 30), 0);
});

test('discovery uses fixed topics, excludes cricket and keeps keys off links', async () => {
  const result = await discoverClips('gaming', 7, 'fixture-key', async (url, options) => {
    assert.equal(url.searchParams.get('videoLicense'), 'creativeCommon');
    assert.equal(url.href.includes('fixture-key'), false);
    assert.equal(options.headers['X-Goog-Api-Key'], 'fixture-key');
    return Response.json({items:['IPL cricket','Speed gaming'].map(title =>
      ({id:{videoId:'abcd1234567'},snippet:{title}}))});
  });
  assert.deepEqual(result.items.map(item => item.title), ['Speed gaming']);
  assert.equal((await discoverClips('tennis', 1)).configured, false);
  await assert.rejects(discoverClips('cricket', 1));
});
