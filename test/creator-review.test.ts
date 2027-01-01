import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPlatform, gameOptions } from 'onvo-multiplayer/api';
import * as sdk from 'onvo-multiplayer';

test('the hosted API and existing root entry share one client and one options snapshot', () => {
  assert.equal(createPlatform, sdk.createPlatform);
  assert.equal(gameOptions, sdk.gameOptions);
});

test('game options are available offline and live discovery sends no creator credential', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.href, 'https://api.onvo.me/v3/games/discover/options');
    assert.equal(init.method, 'GET');
    assert.equal(new Headers(init.headers).has('authorization'), false);
    return Response.json({ data: gameOptions });
  });
  const api = createPlatform({ getAccessToken: () => assert.fail('public request') });
  assert.ok(gameOptions.categories.length && gameOptions.locales.length);
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(await api.gameOptions(), gameOptions);
  assert.equal(fetch.mock.callCount(), 1);
});

test('creator operations use authenticated, version-specific requests without implicit publication', async (t) => {
  const calls: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer creator-session');
    calls.push([init.method, url.pathname + url.search, init.body && JSON.parse(String(init.body))]);
    if (init.method === 'GET') return Response.json({
      data: {
        version: 3, decision: 'changes_requested', issues: [], note: 'Use original artwork.',
        submitted_at: '2026-01-02T00:00:00Z', reviewed_at: '2026-01-02T02:00:00Z',
      },
    });
    return Response.json({
      data: url.pathname.endsWith('/review')
        ? { version: 3, decision: 'pending', issues: [], submitted_at: '2026-01-02T00:00:00Z', reviewed_at: null }
        : { version: 3 },
    });
  });
  const api = createPlatform({ endpoint: 'http://localhost/v3', getAccessToken: () => 'creator-session' });
  const edit = { expected_update: '2026-01-01T00:00:00Z', gallery: [{ existing: 1 }, { file_id: 'photo' }] };
  await api.update('coast', edit);
  const staged = await api.reuseBuild('coast', 2);
  const review = await api.review('coast', staged.version);
  assert.equal(review.decision, 'pending');
  assert.equal(review.reviewed_at, null);
  assert.equal(review.version, staged.version);
  const feedback = await api.reviewStatus('coast', staged.version);
  assert.equal(feedback.decision, 'changes_requested');
  assert.equal(feedback.note, 'Use original artwork.');
  assert.deepEqual(calls, [
    ['PATCH', '/v3/games/coast', edit],
    ['POST', '/v3/games/coast/builds/reuse', { version: 2 }],
    ['POST', '/v3/games/coast/review', { version: 3 }],
    ['GET', '/v3/games/coast/review?version=3', undefined],
  ]);
});

test('a live release retains its review when a later draft has a separate decision', async (t) => {
  const submitted = { issues: [], submitted_at: '2026-01-02T00:00:00Z' };
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    data: {
      live: 2,
      latest: 3,
      live_review: { ...submitted, version: 2, decision: 'pending', reviewed_at: null },
      latest_review: { ...submitted, version: 3, decision: 'approved', reviewed_at: '2026-01-02T02:00:00Z' },
    },
  }));
  const api = createPlatform({ endpoint: 'http://localhost/v3', getAccessToken: () => 'creator-session' });
  const draft = await api.draft('coast');
  assert.equal(draft.live_review?.version, draft.live);
  assert.equal(draft.live_review?.decision, 'pending');
  assert.equal(draft.latest_review?.version, draft.latest);
  assert.equal(draft.latest_review?.decision, 'approved');
});

test('live links pin a deployment without publishing the game to the Store', async (t) => {
  const calls: unknown[] = [];
  const alias = 'link_' + 'a'.repeat(40);
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    const auth = new Headers(init.headers).get('authorization');
    calls.push([init.method, url.pathname, auth, init.body && JSON.parse(String(init.body))]);
    return Response.json({ data: { id: alias, version: 3, guests: true } });
  });
  const api = createPlatform({ endpoint: 'http://localhost/v3', getAccessToken: () => 'creator-session' });
  const link = await api.goLive('coast', 3);
  await api.get(link.id);
  await api.takeOffline('coast');
  assert.deepEqual(calls, [
    ['POST', '/v3/games/coast/play-link', 'Bearer creator-session', { version: 3 }],
    ['GET', '/v3/games/' + alias + '/live', null, undefined],
    ['DELETE', '/v3/games/coast/play-link', 'Bearer creator-session', undefined],
  ]);
});
