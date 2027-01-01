import { createHash } from 'node:crypto';
import { ingressPolicy as policy } from './room-policy.js';

// A digest is only useful for confirming consumption on this worker. It
// cannot authenticate a socket and is never returned to the public client.
export const fingerprint = (ticket: string) => createHash('sha256').update(ticket).digest('hex');
type Pending = { until: number; confirm: () => Promise<unknown> };
type Batch = { origin: string; pending: Map<string, Pending>; timer?: NodeJS.Timeout; polling: boolean };

// Coalesce secondary probes by worker. If the owner API or worker disappears,
// the full Redis lease remains in force without requiring a cleanup process.
export class ReceiptTracker {
  private batches = new Map<string, Batch>();
  private closed = false;
  constructor(
    private secret: string,
    private origin: (id: string) => string | undefined,
  ) {}
  track(worker: { id: string; origin: string }, ticket: string, confirm: Pending['confirm']) {
    if (this.closed) return;
    let batch = this.batches.get(worker.id);
    if (!batch || batch.origin !== worker.origin) {
      clearTimeout(batch?.timer);
      batch = { origin: worker.origin, pending: new Map(), polling: false };
      this.batches.set(worker.id, batch);
    }
    if (batch.pending.size >= 4096) return;
    batch.pending.set(fingerprint(ticket), { until: performance.now() + policy.ticketMs, confirm });
    this.schedule(worker.id, batch);
  }
  private schedule(id: string, batch: Batch) {
    if (batch.timer || batch.polling || this.batches.get(id) !== batch) return;
    if (!batch.pending.size) {
      this.batches.delete(id);
      return;
    }
    batch.timer = setTimeout(() => void this.poll(id, batch), 350).unref();
  }
  private async poll(id: string, batch: Batch) {
    batch.timer = undefined;
    if (this.batches.get(id) !== batch) return;
    if (this.origin(id) !== batch.origin) {
      this.batches.delete(id);
      return;
    }
    batch.polling = true;
    const ids: string[] = [];
    let remaining = batch.pending.size;
    for (const [hash, p] of batch.pending) {
      if (remaining <= 0) break;
      remaining--;
      batch.pending.delete(hash);
      if (performance.now() >= p.until) continue;
      batch.pending.set(hash, p);
      ids.push(hash);
      if (ids.length >= 256) break;
    }
    try {
      if (!ids.length) return;
      const r = await fetch(batch.origin + '/fleet/receipts', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(1200),
        headers: { 'content-type': 'application/json', 'x-onvo-worker': this.secret, 'x-onvo-shard': id },
        body: JSON.stringify(ids),
      });
      if (!r.ok) {
        await r.body?.cancel();
        return;
      }
      const hits: unknown = await r.json();
      if (this.batches.get(id) !== batch || !Array.isArray(hits) || hits.length > ids.length) return;
      const confirmed = [];
      for (const index of hits) {
        if (!Number.isInteger(index) || index < 0 || index >= ids.length) continue;
        const hash = ids[index]!;
        const p = batch.pending.get(hash);
        if (!p) continue;
        batch.pending.delete(hash);
        confirmed.push(p.confirm());
      }
      await Promise.allSettled(confirmed);
    } catch {
      /* Missing proof keeps the original, conservative expiry. */
    } finally {
      batch.polling = false;
      this.schedule(id, batch);
    }
  }
  close() {
    this.closed = true;
    for (const b of this.batches.values()) clearTimeout(b.timer);
    this.batches.clear();
  }
}
