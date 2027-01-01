// This observes only the outer page. Never read a resource name, script,
// attribution, URL or the contents of the sandbox.
const windowMs = 10000;
const types = { longtask: 'longTasks', 'long-animation-frame': 'longFrames' };

export function performanceSample(start) {
  let downloaded, mounted, archiveBytes;
  const elapsed = () => Math.min(600000, Math.max(0, Math.round(performance.now() - start)));
  return {
    downloaded(size) {
      downloaded = elapsed();
      archiveBytes = size;
    },
    mounted() {
      mounted = elapsed();
    },
    observe(loadMs, send) {
      if (!Number.isSafeInteger(archiveBytes) || archiveBytes < 1 || !(mounted >= downloaded && loadMs >= mounted))
        return;
      const sample = {
        loadMs, downloadMs: downloaded, verifyMs: mounted - downloaded,
        mountMs: loadMs - mounted, archiveBytes, observedMs: 0,
      };
      const began = performance.now();
      let observer, timer, sent = false;
      const count = entries => {
        for (const entry of entries) {
          const key = types[entry.entryType];
          if (Object.hasOwn(sample, key) && entry.startTime >= began && entry.startTime < began + windowMs)
            sample[key] = Math.min(1000, sample[key] + 1);
        }
      };
      function finish() {
        if (sent) return;
        sent = true;
        clearTimeout(timer);
        if (observer) {
          sample.observedMs = Math.min(windowMs, Math.max(0, Math.round(performance.now() - began)));
          try { count(observer.takeRecords()); } catch {}
          observer.disconnect();
        }
        send(sample);
      }
      try {
        const supported = globalThis.PerformanceObserver?.supportedEntryTypes;
        const entryTypes = Object.keys(types).filter(type => supported?.includes(type));
        if (entryTypes.length) {
          observer = new PerformanceObserver(list => { if (!sent) count(list.getEntries()); });
          observer.observe({ entryTypes });
          for (const type of entryTypes) sample[types[type]] = 0;
          timer = setTimeout(finish, windowMs);
          return finish;
        }
      } catch {
        observer?.disconnect();
        observer = undefined;
      }
      // Unsupported is distinct from observing zero delays.
      finish();
    },
  };
}
