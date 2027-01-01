import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlatform, gameSiteDocument, type GameDomain } from 'onvo-multiplayer';

const binding: GameDomain = {
  id: 'a'.repeat(48), domain: 'play.example.com', verified: true, source: 'link',
  txt: { name: '_onvo.play.example.com', value: 'public-dns-proof' },
};

test('a verified game site includes only the ONVO frame and the escaped game title', () => {
  const html = gameSiteDocument(binding, 'Rally "</title><script>1</script>');
  assert.ok(html.includes('https://onvo.me/embed/' + binding.id));
  assert.ok(html.includes('&quot;&lt;/title&gt;'));
  assert.doesNotMatch(html, /<script|public-dns-proof|<base|<form/);
  assert.throws(() => gameSiteDocument({ ...binding, verified: false }, 'Rally'));
  assert.throws(() => gameSiteDocument({ ...binding, id: '" onload="bad' }, 'Rally'));
});

test('owner requests bind one release and can disconnect only the selected binding', async t => {
  const calls: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer creator-session');
    calls.push([init.method, url.pathname, init.body && JSON.parse(String(init.body))]);
    return Response.json({ data: init.method === 'DELETE' ? { disconnected: true } : binding });
  });
  const api = createPlatform({ endpoint: 'http://localhost/v3', getAccessToken: () => 'creator-session' });
  await api.domains.prepare('rally', binding.domain, 'link');
  await api.domains.prepare('rally', binding.domain, 'link', 'oblien');
  const current = await api.domains.get('rally');
  assert.equal(current?.id, binding.id);
  await api.domains.verify('rally', binding.id);
  await api.domains.disconnect('rally', binding.id);
  assert.throws(() => api.domains.disconnect('rally', '../other'));
  const path = '/v3/games/rally/domain';
  assert.deepEqual(calls, [
    ['POST', path, { domain: binding.domain, source: 'link' }],
    ['POST', path, { domain: binding.domain, source: 'link', hosting: 'oblien' }],
    ['GET', path, undefined],
    ['POST', path + '/verify', { id: binding.id }],
    ['DELETE', path + '/' + binding.id, undefined],
  ]);
});
