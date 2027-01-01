// Bounded diagnostic samples. Compute percentiles on a private probe only.
// A quiet process reports unknown instead of carrying old peaks indefinitely.
export class LatencyWindow {
  private cursor = 0;
  private readonly values = new Uint16Array(512);
  private readonly times = new Float64Array(512);
  record(ms: number, now = performance.now()) {
    const i = this.cursor++ % this.values.length;
    this.times[i] = now;
    this.values[i] = Math.max(0, Math.min(65535, Math.ceil(ms)));
  }
  p95(now = performance.now()) {
    const samples: number[] = [];
    for (let i = 0; i < Math.min(this.cursor, this.values.length); i++)
      if (now - this.times[i]! <= 30000) samples.push(this.values[i]!);
    if (!samples.length) return undefined;
    samples.sort((a, b) => a - b);
    return samples[Math.ceil(samples.length * 0.95) - 1];
  }
}
