import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';

type Entry = { entryType: string; startTime: number };
type Callback = (records: { getEntries: () => Entry[] }) => void;
async function fixture(t: TestContext, supported?: string[]) {
  const { performanceSample } = await import(new URL('../player/controllers/performance.js', import.meta.url).href);
  let now = 120, disconnects = 0;
  let observed: string[] = [];
  let deliver: Callback | undefined;
  class Observer {
    static supportedEntryTypes = supported;
    constructor(fn: Callback) { deliver = fn; }
    observe(config: { entryTypes: string[] }) { observed = config.entryTypes; }
    takeRecords() { return [{ entryType: 'longtask', startTime: 410 }]; }
    disconnect() { disconnects++; }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'PerformanceObserver');
  Object.defineProperty(globalThis, 'PerformanceObserver', { value: supported ? Observer : undefined, configurable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'PerformanceObserver', original);
    else Reflect.deleteProperty(globalThis, 'PerformanceObserver');
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(performance, 'now', () => now);
  const sample = performanceSample(20);
  sample.downloaded(4000);
  now = 150;
  sample.mounted();
  now = 400;
  const reports: object[] = [];
  const finish = sample.observe(200, (data: object) => reports.push(data));
  return {
    finish, reports, observed,
    disconnects: () => disconnects,
    deliver(entries: Entry[]) { deliver?.({ getEntries: () => entries }); },
    advance(ms: number) { now += ms; t.mock.timers.tick(ms); },
  };
}

const phases = { loadMs: 200, downloadMs: 100, verifyMs: 30, mountMs: 70, archiveBytes: 4000 };
test('an unsupported observer reports phases with absent counters', async t => {
  const f = await fixture(t);
  assert.deepEqual(f.reports, [{ ...phases, observedMs: 0 }]);
  assert.equal(f.disconnects(), 0);
});

test('one bounded window reports supported counts only, without scripts or resource metadata', async t => {
  const f = await fixture(t, ['longtask', 'resource', 'long-animation-frame']);
  assert.deepEqual(f.observed, ['longtask', 'long-animation-frame']);
  f.advance(3000);
  const task = { entryType: 'longtask', startTime: 690, name: 'private' };
  f.deliver([task, { ...task, startTime: 360 }, { ...task, entryType: 'resource' }]);
  f.deliver([{ entryType: 'long-animation-frame', startTime: 880 }]);
  f.advance(7000);
  f.finish();
  f.deliver([task]);
  assert.deepEqual(f.reports, [{ ...phases, observedMs: 10000, longTasks: 2, longFrames: 1 }]);
  assert.equal(f.disconnects(), 1);
});

test('a foreground interruption sends only partial duration and stops further observation', async t => {
  const f = await fixture(t, ['long-animation-frame']);
  f.advance(1750);
  f.finish();
  f.advance(20000);
  assert.equal(f.disconnects(), 1);
  assert.deepEqual(f.reports, [{ ...phases, observedMs: 1750, longFrames: 0 }]);
});
