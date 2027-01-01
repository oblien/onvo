import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// Exercises the actual browser module, including the fallback path.
const controller = '../player/controllers/frame.js';
const { fetchArchive, fetchGameSource, gameSourceUrl } = await import(controller);
import { packGame } from '../src/upload.js';
const source = 'var OnvoGame = { mount() {} }';
const sha256 = createHash('sha256').update(source).digest('hex');
const game = { game: 'island', sha256, page_url: 'https://games.example.org/studio/island/' };
test('download reports measured bytes and verifies the archive without a content-length header', async (t) => {
  const { blob, declaration, key } = await packGame([{ path: 'game.js', data: new Blob([source]) }]);
  const pack = { ...declaration, key, url: 'https://cdn.oblien.com/test.zip' };
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const split = Math.floor(bytes.length / 3);
  const progress: Array<string | number> = [];
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(c) {
      c.enqueue(bytes.slice(0, split));
      c.enqueue(bytes.slice(split));
      c.close();
    },
  })));
  const files = await fetchArchive(pack, new AbortController().signal, false,
    (value: string | number) => progress.push(value));
  assert.equal(await files[0].data.text(), source);
  assert.deepEqual(progress, [0, Math.floor(100 * split / bytes.length), 100, 'Verifying game…']);
  await assert.rejects(fetchArchive({ ...pack, size: bytes.length - 1 }, new AbortController().signal), /wrong_release/);
});
test('an idle CDN request times out even on browsers without AbortSignal.any', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', async (_url: URL, init: RequestInit) =>
    new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(Error('aborted')))));
  const hung = fetchArchive({ url: 'https://cdn.oblien.com/test.zip', size: 12 }, new AbortController().signal);
  t.mock.timers.tick(30001);
  await assert.rejects(hung, /download_timeout/);
});
test('the hosted player accepts HTTPS bases with arbitrary hostnames and paths', async (t) => {
  const uri = gameSourceUrl(game.page_url, sha256);
  assert.equal(uri, game.page_url + 'game.json?digest=' + sha256);
  for (const url of [
    '//site.test',
    'http://site.test',
    'data:text/html,test',
    'https://foo@site.test',
    'https://site.test/?a=1',
  ]) {
    assert.throws(() => gameSourceUrl(url, sha256));
  }
  const fetcher = t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    assert.equal(url, uri);
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.referrerPolicy, 'no-referrer');
    assert.equal(opts.redirect, 'error');
    return new Response(source);
  });
  assert.equal(await fetchGameSource(game, new AbortController().signal), source);
  assert.equal(fetcher.mock.callCount(), 1);
});
test('stale or oversize bytes fall back only to a matching approved release', async (t) => {
  const responses = [
    new Response('older'),
    new Response(source),
    new Response(source, { headers: { 'Content-Length': '999999999' } }),
    new Response('different'),
  ];
  const fetcher = t.mock.method(globalThis, 'fetch', async () => responses.shift());
  const signal = new AbortController().signal;
  assert.equal(await fetchGameSource(game, signal), source);
  assert.equal(fetcher.mock.calls[1]?.arguments[0], '/game/island/game.json?digest=' + sha256);
  await assert.rejects(fetchGameSource(game, signal), /wrong_release/);
});
