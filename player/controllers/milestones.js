// The sandbox is untrusted. Validate here even though the SDK also filters
// well-behaved callers. Nothing from the host is returned to the frame.
const kinds = new Set(['level.start', 'level.complete', 'level.fail', 'objective.complete', 'tutorial.complete']);

export function reportMilestones(play, active, send) {
  const seen = play.milestones ??= new Set();
  let tail = Promise.resolve();
  let pausedUntil = 0;
  return (kind, milestone) => {
    if (seen.size >= 32 || !kinds.has(kind) || !Number.isInteger(milestone) ||
        milestone < 1 || milestone > 1024 || !active()) return;
    const key = kind + milestone;
    if (seen.has(key)) return;
    seen.add(key);
    // At most one request in flight. Drop bursts during an outage.
    tail = tail.then(() => {
      if (active() && Date.now() >= pausedUntil) return send(kind, milestone);
    }).catch(() => {
      pausedUntil = Date.now() + 30000;
    });
  };
}
