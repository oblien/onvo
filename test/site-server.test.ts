import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { WebSocket } from 'ws';
import { createClient } from 'onvo-multiplayer';
import { createMultiplayer, createRoomServer, liveKit, type RoomServerOptions } from 'onvo-multiplayer/server';

const gameId = 'rally';
const origin = 'https://rally.example';
const alice = { gameId, userId: 'private-id-1', displayName: 'Alice' };
const bob = { gameId, userId: 'private-id-2', displayName: 'بلال' };
const config = { games: [gameId, 'chess'], origins: [origin] };
const apiKey = 't'.repeat(43);

async function start(t: TestContext, options: Partial<RoomServerOptions> = {}) {
  const app = createRoomServer({ ...config, ...options });
  t.after(() => app.close());
  const { port } = await app.listen();
  const endpoint = 'http://127.0.0.1:' + port + '/v3';
  const client = (token: string, game = gameId) => createClient({ endpoint, gameId: game, getToken: () => token });
  return { app, endpoint, client };
}
async function wait(check: () => boolean) {
  const end = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > end) assert.fail('Timed out waiting for ' + check);
    await pause(10);
  }
}

test('self-hosted multiplayer uses site users, scoped discovery, chat, game events and authoritative state', async t => {
  const { app, client } = await start(t);
  const a = app.issueGrant(alice);
  const b = app.issueGrant(bob);
  const host = await client(a.token).rooms.create({ name: 'Rally', capacity: 4, allowGuests: false });
  assert.equal((await client(b.token).rooms.list())[0]?.id, host.id);
  const guest = await client(b.token).rooms.join(host.id);
  await wait(() => host.getSnapshot().members.length === 2);
  assert.deepEqual(host.getSnapshot().members.map(m => m.guestName), ['Alice', 'بلال']);
  assert.ok(host.getSnapshot().members.every(m => !m.guest));
  for (const secret of [alice.userId, bob.userId, a.token, b.token])
    assert.equal(JSON.stringify(host.getSnapshot()).includes(secret), false);
  const events: string[] = [];
  host.onChat(m => events.push(m.text));
  host.onEvent(e => events.push(e.name));
  await guest.chat('Ready!');
  await guest.send('jump', { x: 5 }, { to: 'host' });
  await assert.rejects(guest.setState(2), { code: 'host_only' });
  await host.setState({ score: 1 });
  await wait(() => events.length === 2 && guest.getSnapshot().version === 1);
  assert.deepEqual(events, ['Ready!', 'jump']);
  assert.deepEqual(guest.getSnapshot().state, { score: 1 });
  const chess = app.issueGrant({ ...bob, gameId: 'chess' });
  assert.deepEqual(await client(chess.token, 'chess').rooms.list(), []);
  await assert.rejects(client(chess.token, 'chess').rooms.join(host.id), { code: 'unavailable' });
  await assert.rejects(client(b.token, 'chess').rooms.list(), { code: 'invalid_grant' });
  app.revokeUser(bob);
  await wait(() => guest.getSnapshot().status === 'closed' && host.getSnapshot().members.length === 1);
  await assert.rejects(client(b.token).rooms.list(), { code: 'invalid_grant' });
  assert.deepEqual(await client(chess.token, 'chess').rooms.list(), []);
  await host.end();
  assert.equal(app.stats().rooms, 0);
});

test('origins, bearer grants and independent services cannot substitute for one another', async t => {
  for (const o of ['*', 'null', 'https://*.example', 'http://unsafe.example', origin + '/path', 'https://user@example.com'])
    assert.throws(() => createRoomServer({ ...config, origins: [o] }));
  assert.throws(() => createRoomServer({ ...config, apiKey: 'secret' }));
  assert.throws(() => createRoomServer({ ...config, limits: { grants: Infinity } }));
  const { app, endpoint, client } = await start(t);
  const other = await start(t);
  assert.throws(() => app.issueGrant({ ...bob, gameId: 'unknown' }), { code: 'invalid_game' });
  assert.throws(() => app.issueGrant({ ...bob, displayName: 'spoof\nname' }), { code: 'invalid_guest_name' });
  assert.throws(() => app.issueGrant({ ...bob, ttlSeconds: -1 }), { code: 'invalid_lifetime' });
  const { token } = app.issueGrant(bob);
  await assert.rejects(other.client(token).rooms.list(), { code: 'invalid_grant' });
  await assert.rejects(client(token).rooms.create({ guestName: 'Alice' }), { code: 'invalid_guest_name' });
  await assert.rejects(client(token).rooms.create({ anonymous: true }), { code: 'site_identity_required' });
  const rooms = endpoint + '/play/rally/rooms';
  const headers = { origin, authorization: 'Bearer ' + token };
  const allowed = await fetch(rooms, { method: 'OPTIONS', headers: { origin } });
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('access-control-allow-origin'), origin);
  assert.equal((await fetch(rooms)).status, 401);
  const response = await fetch(rooms, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  const denied = await fetch(rooms, { headers: { ...headers, origin: origin + '.bad' } });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
  const ws = new WebSocket(endpoint.replace('http:', 'ws:') + '/play/socket', { origin: 'https://wrong.example' });
  await new Promise<void>((ok, fail) => { ws.once('error', () => ok()); ws.once('open', () => fail(Error('origin accepted'))); });
  for (const path of ['/site/grants', '/play/rally/guest', '/play/rally/rooms/abc/control', '/play/rally/rooms/abc/roster'])
    assert.equal((await fetch(endpoint + path, { method: 'POST', headers })).status, 404);
});

test('a site without media still has chat but cannot issue voice grants', async t => {
  const { app, client } = await start(t);
  const host = await client(app.issueGrant(alice).token).rooms.create({ voice: true });
  assert.equal(host.getSnapshot().voiceAvailable, false);
  assert.equal(host.getSnapshot().chat, true);
  await assert.rejects(host.voiceAccess(), { code: 'voice_disabled' });
  await host.end();
});

test('site voice uses microphone grants, rotates on mute and respects host voice controls', async t => {
  let retired = 0;
  const media = createServer((req, res) => {
    if (req.url?.endsWith('/DeleteRoom')) retired++;
    req.resume();
    res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
  });
  media.listen(0, '127.0.0.1');
  await once(media, 'listening');
  t.after(() => { media.close(); media.closeAllConnections(); });
  const address = media.address();
  assert.ok(address && typeof address !== 'string');
  const input = {
    url: 'wss://voice.example.com', serviceUrl: 'http://127.0.0.1:' + address.port,
    apiKey: 'example', secret: 's'.repeat(48),
  };
  await assert.rejects(liveKit({ ...input, url: 'ws://voice.example.com' }));
  await assert.rejects(liveKit({ ...input, serviceUrl: 'http://voice.example.com' }));
  const voice = await liveKit(input);
  assert.ok(!JSON.stringify(voice).includes(input.secret));
  const { app, client } = await start(t, { voice });
  const host = await client(app.issueGrant(alice).token).rooms.create({ voice: true });
  const peer = await client(app.issueGrant(bob).token).rooms.join(host.id);
  const { selfId, policy } = peer.getSnapshot();
  assert.equal(policy?.tier, 'free');
  assert.ok(policy?.expiresAt);
  assert.equal(policy.voiceIncluded, true);
  const access = await peer.voiceAccess();
  assert.equal(access.publish, true);
  assert.equal(access.url, input.url);
  const claims = JSON.parse(Buffer.from(access.token.split('.')[1]!, 'base64url').toString());
  assert.equal(claims.sub, selfId);
  assert.deepEqual(claims.video.canPublishSources, ['microphone']);
  assert.equal(claims.video.canPublishData, false);
  assert.ok(!JSON.stringify(claims).includes(bob.userId));
  await host.mute(selfId, true, 'voice');
  await wait(() => !peer.getSnapshot().audience.canSpeak && retired > 0);
  const muted = await peer.voiceAccess();
  assert.notEqual(muted.revision, access.revision);
  assert.equal(muted.publish, false);
  await host.setVoiceEnabled(false);
  await wait(() => !peer.getSnapshot().voice && retired > 1);
  await assert.rejects(peer.voiceAccess(), { code: 'voice_disabled' });
  await peer.chat('Still here');
  await host.end();
});

test('server keys are optional, cannot be used from a browser and never work as play grants', async t => {
  const { endpoint, client } = await start(t, { apiKey });
  const post = (path: string, key: string, headers = {}) => fetch(endpoint + '/site/' + path, {
    method: 'POST', body: JSON.stringify(alice), headers: { ...headers, authorization: 'Bearer ' + key },
  });
  assert.equal((await post('grants', 'x'.repeat(43))).status, 401);
  assert.equal((await post('grants', apiKey, { origin })).status, 401);
  await assert.rejects(client(apiKey).rooms.list(), { code: 'invalid_grant' });
  const grant = await post('grants', apiKey);
  assert.equal(grant.status, 201);
  assert.equal(grant.headers.get('cache-control'), 'no-store');
  const { data } = await grant.json();
  assert.deepEqual(await client(data.token).rooms.list(), []);
  assert.equal((await post('revoke', apiKey)).status, 200);
  await assert.rejects(client(data.token).rooms.list(), { code: 'invalid_grant' });
});

test('grant expiry releases sockets and capacity and revocation invalidates unclaimed tickets', async t => {
  const { app, client, endpoint } = await start(t, { limits: { grants: 1 } });
  const { token } = app.issueGrant({ ...alice, ttlSeconds: 1 });
  assert.throws(() => app.issueGrant(bob), { status: 429 });
  const host = await client(token).rooms.create();
  await wait(() => host.getSnapshot().status === 'closed' && app.stats().grants === 0 && app.stats().sockets === 0);
  await assert.rejects(client(token).rooms.list(), { code: 'invalid_grant' });
  const seat = app.issueGrant(alice);
  const response = await fetch(endpoint + '/play/rally/rooms', {
    method: 'POST', body: '{}', headers: { authorization: 'Bearer ' + seat.token },
  });
  assert.equal(response.status, 201);
  assert.equal(app.stats().tickets, 1);
  app.revokeUser(alice);
  assert.equal(app.stats().tickets, 0);
  await app.close();
  assert.throws(() => app.issueGrant(bob));
});

test('a remote website backend admits, drains and revokes through one server client', async t => {
  const { endpoint, client } = await start(t, { apiKey });
  assert.throws(() => createMultiplayer({ endpoint, apiKey: 'obl_v2_' + apiKey }));
  await assert.rejects(createMultiplayer({ endpoint, apiKey: 'X'.repeat(43) }).stats(), { status: 401 });
  const control = createMultiplayer({ endpoint, apiKey });
  const player = await control.issueGrant(alice);
  const host = await client(player.token).rooms.create();
  assert.equal((await control.stats()).rooms, 1);
  await control.drain();
  assert.equal((await control.stats()).draining, true);
  await assert.rejects(client(player.token).rooms.create(), { code: 'worker_unavailable' });
  assert.equal(host.getSnapshot().status, 'connected');
  await host.setState({ running: true });
  await control.revokeUser(alice);
  await wait(() => host.getSnapshot().status === 'closed');
  await control.drain(false);
  assert.equal((await control.stats()).rooms, 0);
});
