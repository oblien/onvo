import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from 'onvo-multiplayer';

function fixture(t: TestContext, sequence: ('upgrade' | 'auth' | 'ok')[], html = false) {
  const prior = { fetch, WebSocket };
  t.after(() => {
    Object.assign(globalThis, prior);
  });
  const calls = { admission: 0, dial: 0, auth: 0 };
  const cancel = new AbortController();
  globalThis.fetch = async () => {
    calls.admission++;
    if (html) return new Response('<html>Unavailable</html>');
    return Response.json({ data: { roomId: 'room', ticket: 'single-use' } });
  };
  class Socket {
    onclose?: (event: { code: number; reason: string }) => void;
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    state = sequence[calls.dial++];
    constructor() {
      queueMicrotask(() => {
        if (this.state === 'upgrade') this.close();
        else this.onopen?.();
      });
    }
    send(data: string) {
      assert.equal(JSON.parse(data).ticket, 'single-use');
      calls.auth++;
      if (this.state === 'auth') this.close();
      else this.onmessage?.({ data: JSON.stringify({ type: 'welcome', room: { id: 'room' }, selfId: 'a' }) });
    }
    close() {
      this.onclose?.({ code: 1006, reason: '' });
    }
  }
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  const client = createClient({
    endpoint: 'https://test.invalid/v3',
    gameId: 'test',
    getToken: () => 'grant',
  });
  return { calls, cancel, enter: () => client.rooms.create({}, { signal: cancel.signal }) };
}

test('two failed upgrades use one reservation and send the ticket exactly once', async (t) => {
  const { calls, enter } = fixture(t, ['upgrade', 'upgrade', 'ok']);
  const room = await enter();
  assert.equal(room.getSnapshot().status, 'connected');
  assert.deepEqual(calls, { admission: 1, dial: 3, auth: 1 });
});

test('a disconnect after authentication starts cannot replay the ticket', async (t) => {
  const { calls, enter } = fixture(t, ['auth']);
  await assert.rejects(enter(), { code: 'connection_lost' });
  assert.deepEqual(calls, { admission: 1, dial: 1, auth: 1 });
});

test('upgrade retries stop after three attempts and respect cancellation during backoff', async (t) => {
  const { calls, cancel, enter } = fixture(t, ['upgrade', 'upgrade', 'upgrade', 'upgrade']);
  await assert.rejects(enter(), { code: 'connection_lost' });
  assert.deepEqual(calls, { admission: 1, dial: 3, auth: 0 });
  const pending = enter();
  setTimeout(() => cancel.abort(), 20);
  await assert.rejects(pending, { code: 'cancelled' });
  assert.deepEqual(calls, { admission: 2, dial: 4, auth: 0 });
});

test('an HTML response from an intermediary cannot trigger a duplicate room creation', async (t) => {
  const { calls, enter } = fixture(t, [], true);
  await assert.rejects(enter(), { code: 'service_unavailable' });
  assert.deepEqual(calls, { admission: 1, dial: 0, auth: 0 });
});

test('only capable peers negotiate game handoff and a 4012 close works without a final frame', async (t) => {
  const prior = { fetch, WebSocket };
  t.after(() => { Object.assign(globalThis, prior); });
  const id = 'a'.repeat(20);
  let server = false, client = false;
  const auth: (number | undefined)[] = [];
  globalThis.fetch = async () => Response.json({
    data: { roomId: id, ticket: 'ticket', ...(server ? { handoff: 1 } : {}) },
  });
  let current: Socket;
  class Socket {
    onopen?: () => void;
    onclose?: (event: { code: number; reason: string }) => void;
    onmessage?: (event: { data: string }) => void;
    constructor() {
      current = this;
      queueMicrotask(() => this.onopen?.());
    }
    send(data: string) {
      auth.push(JSON.parse(data).handoff);
      this.onmessage?.({ data: JSON.stringify({ type: 'welcome', room: { id }, selfId: 'player' }) });
    }
    close() {}
  }
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  for (server of [false, true]) {
    for (client of [false, true]) {
      const sdk = createClient({
        endpoint: 'https://test.invalid/v3', gameId: 'test', handoff: client, getToken: () => 'grant',
      });
      const room = await sdk.rooms.resume(id);
      current!.onclose?.({ code: 4012, reason: '' });
      assert.equal(room.getSnapshot().reason, 'game_changed');
      assert.equal(room.getSnapshot().keepVoice, undefined);
      for (const frame of [{ generation: 1 }, { generation: 2, keepVoice: true }, { generation: 1, keepVoice: true }]) {
        const seat = await sdk.rooms.resume(id);
        current!.onmessage?.({ data: JSON.stringify({ type: 'game_changed', ...frame }) });
        assert.equal(seat.getSnapshot().keepVoice,
          server && client && frame.generation === 1 && frame.keepVoice ? true : undefined);
      }
    }
  }
  assert.deepEqual(auth, [undefined, undefined, undefined, 1].flatMap((value) => Array(4).fill(value)));
});

test('one grant cooldown covers every player panel, for guests and signed-in hosts', async (t) => {
  const { createSession } = await import(new URL('../player/controllers/session.js', import.meta.url).href);
  const original = globalThis.fetch;
  const browser = { cookie: '' };
  Object.assign(globalThis, { location: new URL('https://test.invalid'), document: browser });
  t.after(() => {
    globalThis.fetch = original;
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'location');
  });
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  for (const kind of ['guest', 'account']) {
    browser.cookie = kind === 'account' ? 'onvo_access=account-session' : '';
    const paths: string[] = [];
    globalThis.fetch = async (input) => {
      const path = new URL(String(input)).pathname.split('/').pop()!;
      paths.push(path);
      if (paths.length === 1)
        return Response.json(
          { error: { code: 'rate_limited', message: 'Please wait', details: { retryAfterMs: 12000 } } },
          { status: 429 },
        );
      return Response.json({ data: path === 'rooms' ? [] : { token: 'grant' } });
    };
    const session = createSession(
      { game: { game: 'test', online: true }, firstParty: true, signal: new AbortController().signal },
      {},
    );
    const limited = { code: 'rate_limited', status: 429, retryAfterMs: 12000 };
    await Promise.all([assert.rejects(session.list(), limited), assert.rejects(session.benefits(), limited)]);
    now += 3000;
    await assert.rejects(session.info('room'), { ...limited, retryAfterMs: 9000 });
    assert.deepEqual(paths, [kind]);
    now += 9000;
    assert.deepEqual(await session.list(), []);
    assert.deepEqual(paths, [kind, kind, 'rooms']);
  }
});

test('only an explicit capacity wait is retried and no creation queue is cancelled on join', async (t) => {
  const { calls, cancel } = fixture(t, ['ok']);
  const client = createClient({
    endpoint: 'https://test.invalid/v3',
    gameId: 'test',
    getToken: () => 'grant',
  });
  const send = globalThis.fetch;
  const paths: string[] = [];
  globalThis.fetch = async (req, init) => {
    paths.push(new URL(String(req)).pathname);
    if (paths.length <= 2)
      return Response.json(
        { error: { code: 'connection_capacity', details: { retryAfterMs: 1000 } } },
        { status: 429 },
      );
    return send(req, init);
  };
  await assert.rejects(client.rooms.join('room'), {
    code: 'connection_capacity',
    status: 429,
    retryAfterMs: 1000,
  });
  const joined = await client.rooms.join(
    'room',
    {},
    { signal: cancel.signal, onCapacity: (ms) => assert.equal(ms, 1000) },
  );
  assert.equal(joined.getSnapshot().status, 'connected');
  assert.equal(paths.length, 3);
  assert.ok(paths.every((x) => x === '/v3/play/test/rooms/room/join'));
  assert.equal(calls.auth, 1);
});
