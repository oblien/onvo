import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';

// Exercise the hosted controller with a clock we can pause between sockets.
// The browser switch drill covers the real LiveKit transport.
async function fixture(t: TestContext) {
  const { createVoice } = await import(new URL('../player/controllers/voice.js', import.meta.url).href);
  const control = new AbortController();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), {
      RTCPeerConnection: class {}, isSecureContext: true, matchMedia: () => ({ matches: true }),
    }),
    document: Object.assign(new EventTarget(), { hidden: true }),
  });
  Object.assign(navigator, { mediaDevices: { getUserMedia() {} } });
  t.after(() => {
    control.abort();
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });
  const baseline = {
    id: 'room', generation: 1, status: 'connected', selfId: 'player',
    voice: true, voiceAvailable: true, voiceRevision: 7, voiceInstance: 'instance',
    policy: { voiceIncluded: true }, members: [{ id: 'player', connected: true }],
    audience: { voice: 'group', scope: 'alpha', canSpeak: true, managed: true },
  };
  const count = { grants: 0, captures: 0, publications: 0, stops: 0, disconnects: 0 };
  const seat = (snapshot: typeof baseline) => ({
    getSnapshot: () => snapshot,
    async voiceAccess() {
      count.grants++;
      return { revision: snapshot.voiceRevision, publish: snapshot.audience.canSpeak };
    },
  });
  let room = seat({ ...baseline });
  let state = { allowed: false, live: false };
  const voice = createVoice({
    getRoom: () => room,
    signal: control.signal,
    ui: { hint() {}, speakers() {}, update(value: typeof state) { state = value; } },
    loadVoice: async () => ({
      RoomEvent: {}, TrackEvent: {}, Track: { Source: {} },
      createLocalAudioTrack() {
        count.captures++;
        return { once() {}, stop() { count.stops++; }, mediaStreamTrack: { readyState: 'live' } };
      },
      Room: class {
        localParticipant = { publishTrack() { count.publications++; }, unpublishTrack() {} };
        on() {}
        removeAllListeners() {}
        async connect() {}
        async disconnect() { count.disconnects++; }
      },
    }),
  });
  voice.sync();
  await setImmediate();
  voice.toggleMic();
  await setImmediate();
  assert.ok(state.live);
  return {
    count, control, voice,
    live: () => state.live && state.allowed,
    switchGame(keepVoice = true) {
      Object.assign(room.getSnapshot(), { status: 'closed', reason: 'game_changed', keepVoice });
      voice.switchGame();
    },
    async resume(change: Partial<typeof baseline> = {}) {
      room = seat({ ...baseline, generation: 2, ...change });
      voice.sync();
      await setImmediate();
    },
  };
}

test('switch keeps a live grant and mic while replacing the game socket, then stops on leave', async (t) => {
  const f = await fixture(t);
  f.switchGame();
  assert.ok(f.live(), 'mute stays available while transferring');
  await f.resume();
  t.mock.timers.tick(9000);
  assert.ok(f.live());
  assert.deepEqual(f.count, { grants: 1, captures: 1, publications: 1, stops: 0, disconnects: 0 });
  f.control.abort();
  assert.equal(f.count.stops, 1);
  assert.equal(f.count.disconnects, 1);
});

test('muting while transferring leaves the listener connected and does not reopen capture', async (t) => {
  const f = await fixture(t);
  f.switchGame();
  f.voice.toggleMic();
  assert.equal(f.count.stops, 1);
  await f.resume();
  assert.ok(!f.live());
  assert.deepEqual(f.count, { grants: 1, captures: 1, publications: 1, stops: 1, disconnects: 0 });
});

for (const reason of ['missing permission', 'timeout', 'controller abort']) {
  test('immediately closes media on ' + reason, async (t) => {
    const f = await fixture(t);
    f.switchGame(reason !== 'missing permission');
    if (reason === 'timeout') t.mock.timers.tick(8000);
    if (reason === 'controller abort') f.control.abort();
    assert.equal(f.count.stops, 1);
    assert.equal(f.count.disconnects, 1);
    if (reason !== 'controller abort') {
      await f.resume();
      assert.equal(f.count.captures, 1);
      assert.ok(!f.live());
    }
  });
}

for (const change of [
  { voiceInstance: 'recovered' }, { voiceRevision: 8 }, { generation: 3 }, { id: 'other' },
  { selfId: 'replacement', members: [{ id: 'replacement', connected: true }] },
  { audience: { voice: 'group', scope: 'beta', canSpeak: true, managed: true } },
  { audience: { voice: 'group', scope: 'alpha', canSpeak: false, managed: true } },
]) {
  test('never carries a mic across a changed grant ' + JSON.stringify(change), async (t) => {
    const f = await fixture(t);
    f.switchGame();
    await f.resume(change);
    assert.ok(!f.live());
    assert.deepEqual(f.count, { grants: 2, captures: 1, publications: 1, stops: 1, disconnects: 1 });
  });
}
