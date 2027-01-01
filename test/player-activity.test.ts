import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import assert from 'node:assert/strict';

type Packet = {
  kind?: string; source?: string; journey?: string; platform?: string; loadMs?: number;
  lease?: string; seconds?: number; totalSeconds?: number; failure?: string; guest?: string;
};
async function fixture(t: TestContext, v2 = true, game = 'boats', cookie = '', disabled = false) {
  const { gameActivity } = await import(new URL('../player/controllers/activity.js', import.meta.url).href);
  const control = new AbortController();
  const calls: { path: string; data: Packet; auth: string | null; signal?: AbortSignal | null }[] = [];
  const journey = crypto.randomUUID();
  const page = Object.assign(new EventTarget(), { hidden: false, cookie, hasFocus: (): boolean => true });
  const frame = { inert: false };
  const host = new EventTarget();
  let time = 0, acknowledged = 0;
  let changed: (() => void) | undefined;
  let next: (() => Promise<void>) | undefined;
  let response: Response | undefined;
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.UTC(2026, 1, 1) });
  t.mock.method(performance, 'now', () => time);
  t.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
    assert.equal(options.keepalive, true);
    const data = JSON.parse(String(options.body));
    calls.push({ path, data, auth: new Headers(options.headers).get('authorization'), signal: options.signal });
    const pause = next, override = response;
    next = undefined;
    response = undefined;
    if (pause) await pause();
    if (override) return override;
    if (path.endsWith('/active')) acknowledged = data.totalSeconds ?? acknowledged + data.seconds;
    return Response.json({ data: {
      lease: 'h' + calls.length, acknowledgedSeconds: acknowledged, ...(v2 && { pulseSeconds: 60 }),
    } });
  });
  const storedGuest = t.mock.fn(() => crypto.randomUUID());
  const choice = 'onvo:activity:guest-disabled';
  const cleared = t.mock.fn();
  const globals = {
    MutationObserver: class {
      private readonly callback: () => void;
      constructor(callback: () => void) { this.callback = callback; }
      observe() { changed = this.callback; }
      disconnect() { if (changed === this.callback) changed = undefined; }
    },
    document: page, window: host, location: new URL('https://host.test/games/' + game + '/play'),
    localStorage: { getItem: (key:string) => key===choice ? (disabled ? '1' : null) : storedGuest() },
    sessionStorage: { removeItem:cleared, getItem: () => JSON.stringify({ game, at: Date.now(), source: 'recommended', journey }) },
  };
  const original = Object.getOwnPropertyDescriptors(globalThis);
  for (const [name, value] of Object.entries(globals))
    Object.defineProperty(globalThis, name, { value, configurable: true });
  t.after(() => {
    control.abort();
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  const play = { id: crypto.randomUUID(), elapsed: 0, acknowledged: 0 };
  const mount = (signal: AbortSignal) => gameActivity({
    frame, options: { firstParty: true, activityV2: v2, game: { game, version: 1 } },
    signal, root: { querySelector: () => null },
    session: { guest: !cookie.includes('onvo_access='), isCurrent: () => true, room: () => null },
  }, play);
  const activity = mount(control.signal);
  return {
    activity, control, frame, page, host, calls, journey, storedGuest, cleared, play, mount,
    cover(inert: boolean) { frame.inert = inert; changed?.(); },
    elapse(ms: number) { time += ms; },
    reply(data: object) { response = Response.json({ data }); },
    choose(enabled:boolean,notify=true) {
      disabled=!enabled;
      if(notify)host.dispatchEvent(Object.assign(new Event('storage'), { key:choice,newValue:disabled?'1':null }));
    },
    pause: (task: () => Promise<void>) => { next = task; },
    async advance(seconds: number) {
      for (let second = 0; second < seconds; second++) {
        time += 1000;
        t.mock.timers.tick(1000);
        await setImmediate();
      }
    },
    pulses: () => calls.filter(({ path }) => path.endsWith('/active')).map(({ data }) => data),
  };
}

test('a guest choice is checked before reading the guest ID, even after a legacy host rollback',async t=>{
  const f=await fixture(t,false,'boats','',true);
  f.activity?.ready();
  assert.equal(f.storedGuest.mock.callCount(),0);
  assert.deepEqual(f.calls,[]);
});

test('disabling guest measurement leaves the authenticated account path untouched',async t=>{
  const f=await fixture(t,true,'boats','onvo_access=token',true);
  f.activity.ready();
  await setImmediate();
  assert.deepEqual(f.calls.map(c=>c.data.kind),['game.attempt','game.start']);
  assert.equal(f.storedGuest.mock.callCount(),0);
});

test('opt-out aborts an in-flight pulse and prevents later flushes or replay on opt-in', async t=>{
  const f=await fixture(t);
  f.activity.ready();
  await setImmediate();
  let release!:()=>void;
  f.pause(()=>new Promise<void>(resolve=>{release=resolve;}));
  await f.advance(60);
  const pulse=f.calls.at(-1)!;
  assert.ok(pulse.path.endsWith('/active'));
  f.choose(false);
  assert.equal(pulse.signal?.aborted,true);
  assert.deepEqual(f.cleared.mock.calls[0]?.arguments,['onvo:game:source']);
  f.choose(true);
  release();
  await f.advance(600);
  f.activity.flush();
  f.activity.failed();
  f.control.abort();
  await setImmediate();
  assert.equal(f.calls.length,3);
});

test('a retry checks the saved choice even before another tab delivers the storage event',async t=>{
  const f=await fixture(t);
  f.pause(async()=>{throw Error('offline')});
  f.activity.ready();
  await setImmediate();
  f.choose(false,false);
  await f.advance(70);
  assert.deepEqual(f.calls.map(c=>c.data.kind),['game.attempt','game.start']);
});

test('a remaining account alias suppresses a guest launch without touching guest storage', async t => {
  const f = await fixture(t, true, 'boats', 'theme=dark; onvo_vuse=account');
  f.activity?.ready();
  f.control.abort();
  assert.equal(f.storedGuest.mock.callCount(), 0);
  assert.deepEqual(f.calls, []);
});

test('only genuine guests attach the installation ID to an attempt and ready event', async t => {
  const f = await fixture(t);
  f.activity.ready();
  await setImmediate();
  assert.equal(f.storedGuest.mock.callCount(), 1);
  assert.ok(f.calls[0]?.data.guest);
  assert.equal(f.calls[1]?.data.guest, f.calls[0]?.data.guest);
  assert.equal(f.calls[1]?.auth, null);
});

test('an account launch never uses the guest ID, even if its access cookie expires before abort', async t => {
  const f = await fixture(t, true, 'boats', 'onvo_vuse=account; onvo_access=token');
  f.page.cookie = 'onvo_vuse=account';
  f.control.abort();
  await setImmediate();
  assert.equal(f.storedGuest.mock.callCount(), 0);
  assert.deepEqual(f.calls.map(c=>c.data.kind), ['game.attempt']);
  assert.equal(f.calls[0]?.auth, 'Bearer token');
  assert.equal(Object.hasOwn(f.calls[0]!.data, 'guest'), false);
});

test('legacy ready does not downgrade an expired account to guest and retries with the restored token', async t => {
  const f = await fixture(t, false, 'boats', 'onvo_access=token');
  f.page.cookie = '';
  f.activity.ready();
  await setImmediate();
  assert.equal(f.calls.length, 0);
  f.page.cookie = 'onvo_access=restored';
  await f.advance(31);
  assert.equal(f.calls[0]?.auth, 'Bearer restored');
  assert.equal(f.calls[0]?.data.kind, 'game.start');
  assert.equal(Object.hasOwn(f.calls[0]!.data, 'guest'), false);
  assert.equal(f.storedGuest.mock.callCount(), 0);
});

test('a public game with a link_ prefix keeps its recommendation attribution', async t => {
  const f = await fixture(t, true, 'link_puzzle');
  f.activity.ready();
  await setImmediate();
  assert.equal(f.calls[1]?.data.source, 'recommended');
  assert.equal(f.calls[1]?.data.journey, f.journey);
});

test('a private play link always discards stored recommendation attribution', async t => {
  const f = await fixture(t, true, 'link_' + 'a'.repeat(40));
  f.activity.ready();
  await setImmediate();
  assert.equal(f.calls[1]?.data.source, 'link');
  assert.equal(f.calls[1]?.data.journey, undefined);
});

test('attempt precedes ready, 60s snapshots survive loss, a final flush follows an in-flight pulse', async t => {
  const f = await fixture(t);
  assert.equal(f.calls[0]?.data.kind, 'game.attempt');
  await f.advance(2);
  f.activity.ready();
  await setImmediate();
  const start = f.calls[1]!.data;
  assert.equal(start.kind, 'game.start');
  assert.equal(start.loadMs, 2000);
  assert.equal(start.source, 'recommended');
  assert.equal(start.journey, f.journey);
  f.pause(async () => { throw Error('offline'); });
  await f.advance(60);
  assert.equal(f.pulses()[0]?.totalSeconds, 60);
  let deliver!: () => void;
  f.pause(() => new Promise(resolve => { deliver = resolve; }));
  await f.advance(15);
  f.activity.flush();
  f.control.abort();
  deliver();
  await setImmediate();
  assert.deepEqual(f.pulses().map(p => p.totalSeconds), [60, 70, 75]);
  assert.equal(f.calls.filter(({ data }) => data.kind === 'game.start').length, 1);
});

test('excludes the background and idle time and renews without restarting', async t => {
  const f = await fixture(t);
  f.activity.ready();
  await setImmediate();
  await f.advance(4);
  f.page.hidden = true;
  f.page.dispatchEvent(new Event('visibilitychange'));
  await f.advance(700);
  f.page.hidden = false;
  f.page.dispatchEvent(new Event('visibilitychange'));
  await f.advance(6);
  f.activity.input();
  await f.advance(105);
  f.host.dispatchEvent(new Event('pagehide'));
  await setImmediate();
  assert.deepEqual(f.pulses().map(p => p.totalSeconds), [4, 64, 94]);
  assert.equal(f.calls.filter(({ path }) => path.endsWith('/renew')).length, 1);
  assert.equal(f.calls.filter(({ data }) => data.kind === 'game.start').length, 1);
});

test('a known failure suppresses cancel and a pending join cannot cause an early start', async t => {
  const f = await fixture(t);
  f.activity.joined(crypto.randomUUID());
  f.activity.failed('timeout');
  f.activity.failed('network');
  f.control.abort();
  assert.deepEqual(f.calls.map(c => c.data.kind), ['game.attempt', 'game.error']);
  assert.equal(f.calls[1]?.data.failure, 'timeout');
});

test('explicit abort during load records cancellation without a start', async t => {
  const f = await fixture(t);
  f.control.abort();
  assert.deepEqual(f.calls.map(c => c.data.kind), ['game.attempt', 'game.cancel']);
});

test('legacy clients keep the 20s cadence and send the pending remainder on exit', async t => {
  const f = await fixture(t, false);
  f.activity.ready();
  await setImmediate();
  await f.advance(23);
  f.activity.flush();
  await setImmediate();
  assert.equal(f.calls[0]?.data.source, 'store');
  assert.deepEqual(f.pulses().map(p => p.seconds), [20, 3]);
  assert.ok(f.pulses().every(p => p.totalSeconds === undefined));
});

test('with V2 disabled a lost legacy delta retries the same lease and preserves the tail', async t => {
  const f = await fixture(t, false);
  f.reply({ lease: 'old' });
  f.activity.ready();
  await setImmediate();
  f.pause(async () => { throw Error('offline'); });
  await f.advance(20);
  f.reply({ lease: 'next' });
  await f.advance(13);
  f.reply({ lease: 'last' });
  f.activity.flush();
  await setImmediate();
  assert.deepEqual(f.calls.filter(c => c.data.kind).map(c => c.data.kind), ['game.start']);
  assert.deepEqual(f.pulses().map(({ lease, seconds }) => [lease, seconds]), [
    ['old', 20], ['old', 20], ['next', 13],
  ]);
  assert.equal(f.play.acknowledged, 33);
  assert.ok(f.calls.every(({ data }) => !('platform' in data || 'totalSeconds' in data || 'journey' in data)));
});

test('a V1 host renews without restarting and stays on deltas despite a stale V2 offer', async t => {
  const f = await fixture(t, false);
  f.reply({ lease: 'original', acknowledgedSeconds: 0, pulseSeconds: 60 });
  f.activity.ready();
  await setImmediate();
  await f.advance(23);
  f.host.dispatchEvent(new Event('pagehide'));
  await f.advance(600);
  f.host.dispatchEvent(new Event('pageshow'));
  f.activity.input();
  await f.advance(20);
  assert.deepEqual(f.pulses().map(p => p.seconds), [20, 3, 20]);
  assert.equal(f.calls.filter(c => c.path.endsWith('/renew')).length, 1);
  assert.equal(f.calls.filter(c => c.data.kind === 'game.start').length, 1);
});

test('a page restored from the browser cache resumes the same clock without counting its freeze', async t => {
  const f = await fixture(t);
  f.activity.ready();
  await setImmediate();
  await f.advance(3);
  f.elapse(800);
  f.host.dispatchEvent(new Event('pagehide'));
  await f.advance(20);
  f.host.dispatchEvent(new Event('pageshow'));
  await f.advance(4);
  f.elapse(250);
  f.activity.flush();
  await setImmediate();
  assert.deepEqual(f.pulses().map(p => p.totalSeconds), [3, 8]);
  assert.equal(f.play.elapsed, 8050);
  assert.equal(f.calls.filter(c => c.data.kind === 'game.start').length, 1);
});

test('flushes the idle edge once and resumes at input without billing a partial idle tick', async t => {
  const f = await fixture(t);
  f.activity.ready();
  await setImmediate();
  await f.advance(120);
  assert.deepEqual(f.pulses().map(p => p.totalSeconds), [60, 90]);
  f.elapse(950);
  f.activity.input();
  f.elapse(350);
  f.activity.flush();
  assert.equal(f.play.elapsed, 90_350);
  await f.advance(4);
  f.activity.flush();
  await setImmediate();
  assert.deepEqual(f.pulses().map(p => p.totalSeconds), [60, 90, 94]);
});

test('a trailing input in the bridge throttle extends the deadline only to its real time', async t => {
  const f = await fixture(t);
  f.activity.ready();
  await setImmediate();
  await f.advance(10);
  f.activity.input(3600);
  f.activity.input(-1);
  f.activity.input(NaN);
  await f.advance(90);
  assert.equal(f.play.elapsed, 96_400);
  assert.deepEqual(f.pulses().map(p => p.totalSeconds), [60, 96]);
});

test('cover and focus changes retain active fractions and exclude the entire gap', async t => {
  const f = await fixture(t);
  f.activity.ready();
  await setImmediate();
  await f.advance(3);
  f.elapse(700);
  f.cover(true);
  await f.advance(5);
  f.cover(false);
  f.elapse(450);
  f.page.hasFocus = () => false;
  f.host.dispatchEvent(new Event('blur'));
  await f.advance(7);
  f.page.hasFocus = () => true;
  f.host.dispatchEvent(new Event('focus'));
  await f.advance(3);
  f.activity.flush();
  await setImmediate();
  assert.equal(f.play.elapsed, 7_150);
  assert.deepEqual(f.pulses().map(p => p.totalSeconds), [3, 4, 7]);
});

test('a disabled lease cannot resume or replay time when a room revisits the same release', async t => {
  const f = await fixture(t);
  f.activity.ready();
  await setImmediate();
  f.reply({ lease: 'old', paused: true });
  await f.advance(100);
  f.activity.input();
  f.activity.flush();
  f.control.abort();
  assert.equal(f.mount(new AbortController().signal), undefined);
  assert.equal(f.pulses().length, 1);
  assert.equal(f.play.elapsed, 60_000);
});

test('a stale start response cannot replace the lease held by the current room mount', async t => {
  const f = await fixture(t);
  let deliver!: () => void;
  f.pause(() => new Promise(resolve => { deliver = resolve; }));
  f.reply({ lease: 'old', acknowledgedSeconds: 0, pulseSeconds: 60 });
  f.activity.ready();
  f.control.abort();
  const control = new AbortController();
  t.after(() => control.abort());
  const current = f.mount(control.signal);
  f.reply({ lease: 'current', acknowledgedSeconds: 0, pulseSeconds: 60 });
  current.ready();
  await setImmediate();
  deliver();
  await setImmediate();
  const next = new AbortController();
  t.after(() => next.abort());
  control.abort();
  f.mount(next.signal).ready();
  await setImmediate();
  assert.equal(f.calls.at(-1)?.data.lease, 'current');
});

test('stalled timers cannot turn sleep into play and failure ends the clock', async t => {
  const f = await fixture(t);
  f.activity.ready();
  await setImmediate();
  await f.advance(4);
  f.elapse(3600000);
  f.activity.failed();
  await f.advance(60);
  assert.deepEqual(f.pulses().map(p => p.totalSeconds), [4]);
  assert.equal(f.play.elapsed, 4000);
});
