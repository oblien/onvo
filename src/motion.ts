// Shared by the room worker and the public SDK. This file must stay browser-safe.
// On an ordered socket each source owns four fixed layouts. Downstream the
// worker assigns 4 * seat slot + stream. A definition always resets the base.
// Bit 7 = definition, bit 6 = delta, bits 0..5 = stream. Little-endian.
type Value = null | number | boolean | string | Value[] | { [k: string]: Value };
type Node = {
  read(value: Value, out: Values): boolean;
  write(values: Values): Value;
};
// Each recipient needs an independent baseline. These short arrays stay on
// the JS heap, avoiding an ArrayBuffer allocation for every received pose.
type Values = { numbers: number[]; flags: number; needsDouble?: boolean };
export type MotionLayout = {
  name: string;
  peer: string | null;
  compact: boolean;
  shape: Value;
  fields: number;
  flags: number;
  root: Node;
};
export type Sample = Values & { layout: MotionLayout; id: number };
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const fail = (): never => {
  throw Error('invalid_motion');
};
const bytes = (bits: number) => (bits + 7) >>> 3;
const mask = (width: number) => (width === 32 ? 0xffffffff : ((1 << width) - 1) >>> 0);
const validKey = /^[a-zA-Z_][a-zA-Z0-9_]{0,47}$/;
const plain = (value: Value): value is Record<string, Value> =>
  value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;

// Compile only on a new layout. No eval, user-controlled property paths,
// unbounded recursion or unbounded dictionaries. Strings are constants.
function compile(name: string, peer: string | null, compact: boolean, source: Value): MotionLayout {
  if (
    typeof name !== 'string' ||
    !/^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$/.test(name) ||
    typeof compact !== 'boolean'
  )
    return fail();
  let fields = 0,
    flags = 0,
    nodes = 0;
  function walk(v: Value, depth: number): Node {
    if (++nodes > 64 || depth > 5) return fail();
    if (typeof v === 'number') {
      if (fields >= 32) return fail();
      const i = fields++;
      return {
        read(x, out) {
          if (typeof x !== 'number' || !Number.isFinite(x)) return false;
          const n = compact ? Math.fround(x) : x;
          // Avoid silently turning an integer ID or millisecond timestamp
          // into a different integer on the float32 path.
          if (!Number.isFinite(n) || (compact && Number.isInteger(x) && n !== x)) {
            out.needsDouble = true;
            return false;
          }
          out.numbers[i] = n;
          return true;
        },
        write: (s) => s.numbers[i]!,
      };
    }
    if (typeof v === 'boolean') {
      if (flags >= 32) return fail();
      const bit = 1 << flags++;
      return {
        read(x, out) {
          if (typeof x !== 'boolean') return false;
          if (x) out.flags |= bit;
          return true;
        },
        write: (s) => !!(s.flags & bit),
      };
    }
    if (v === null || (typeof v === 'string' && v.length <= 64))
      return { read: (x) => x === v, write: () => v };
    if (Array.isArray(v)) {
      if (v.length > 32) return fail();
      const list = Array.from(v, (item) => walk(item, depth + 1));
      return {
        read(x, out) {
          if (!Array.isArray(x) || x.length !== list.length) return false;
          for (let i = 0; i < list.length; i++) if (!list[i]!.read(x[i]!, out)) return false;
          return true;
        },
        write: (s) => list.map((item) => item.write(s)),
      };
    }
    if (!plain(v)) return fail();
    const keys = Object.keys(v);
    const list = keys.map((key) => {
      if (!validKey.test(key) || ['constructor', 'prototype', '__proto__'].includes(key)) return fail();
      return walk(v[key]!, depth + 1);
    });
    return {
      read(x, out) {
        if (!plain(x) || Object.keys(x).length !== keys.length) return false;
        for (let i = 0; i < keys.length; i++) {
          const key = keys[i]!;
          if (!Object.hasOwn(x, key) || !list[i]!.read(x[key]!, out)) return false;
        }
        return true;
      },
      write(s) {
        const out: Record<string, Value> = {};
        for (let i = 0; i < keys.length; i++) out[keys[i]!] = list[i]!.write(s);
        return out;
      },
    };
  }
  const root = walk(source, 0);
  if (!fields && !flags) return fail();
  const shape = root.write({ numbers: new Array<number>(fields).fill(0), flags: 0 });
  return { name, peer, compact, fields, flags, root, shape };
}

function definition(layout: MotionLayout, peer: string | null) {
  const b = encoder.encode(JSON.stringify([layout.name, peer, layout.compact, layout.shape]));
  if (b.length > 1024) return fail();
  return b;
}

function pack(s: Sample, id: number, prev?: Sample, header?: Uint8Array) {
  const { fields, compact, flags } = s.layout;
  let changed = 0,
    count = 0;
  for (let i = 0; i < fields; i++) {
    if (!prev || s.numbers[i] !== prev.numbers[i]) {
      changed |= 1 << i;
      count++;
    }
  }
  const width = compact ? 4 : 8;
  const delta = prev && (fields - count) * width > bytes(fields);
  const output = new Uint8Array(
    1 +
      (header ? 2 + header.length : 0) +
      bytes(flags) +
      (delta ? bytes(fields) + count * width : fields * width),
  );
  const dv = new DataView(output.buffer);
  let p = 0;
  output[p++] = (header ? 128 : delta ? 64 : 0) | id;
  if (header) {
    dv.setUint16(p, header.length, true);
    p += 2;
    output.set(header, p);
    p += header.length;
  }
  for (let i = 0; i < flags; i += 8) output[p++] = s.flags >>> i;
  if (delta) for (let i = 0; i < fields; i += 8) output[p++] = changed >>> i;
  for (let i = 0; i < fields; i++) {
    if (delta && !(changed & (1 << i))) continue;
    if (compact) dv.setFloat32(p, s.numbers[i]!, true);
    else dv.setFloat64(p, s.numbers[i]!, true);
    p += width;
  }
  return output;
}

// Sender-side stream count is bounded for the life of a socket. Other shapes
// use the compatible JSON path. WebSocket preserves order or closes.
export class MotionWriter {
  private readonly streams: Sample[] = [];
  encode(name: string, data: Value, scope: string | undefined, compact: boolean): Uint8Array | undefined {
    const peer = scope ?? null;
    // A compact caller can reuse a full-precision layout. The reverse would
    // round a signal() payload and is never allowed.
    let prev: Sample | undefined;
    for (const stream of this.streams) {
      const layout = stream.layout;
      if (layout.name === name && layout.peer === peer && (compact || !layout.compact)) {
        prev = stream;
        break;
      }
    }
    if (!prev && this.streams.length >= 4) return;
    let layout = prev?.layout,
      header: Uint8Array | undefined;
    if (!layout) {
      try {
        layout = compile(name, peer, compact, data);
        header = definition(layout, peer);
        // Keep room for a server-assigned peer ID and the JSON fallback.
        if (header.length > 960 || encoder.encode(JSON.stringify(data)).length > 1800) return;
      } catch {
        return;
      }
    }
    const id = prev?.id ?? this.streams.length;
    const s: Sample = { id, layout, numbers: new Array<number>(layout.fields), flags: 0 };
    if (!layout.root.read(data, s)) {
      if (s.needsDouble && layout.compact) return this.encode(name, data, scope, false);
      return;
    }
    const out = pack(s, id, prev, header);
    this.streams[id] = s;
    return out;
  }
}

export class MotionReader {
  private readonly streams: Sample[] = [];
  constructor(private readonly upstream: boolean) {}
  read(input: Uint8Array, receive: (s: Sample) => void) {
    const dv = new DataView(input.buffer, input.byteOffset, input.byteLength);
    let p = 0,
      items = 0;
    if (!input.length || input.length > (this.upstream ? 2048 : 16384)) return fail();
    while (p < input.length) {
      const tag = input[p++]!,
        id = tag & 63,
        announce = !!(tag & 128),
        delta = !!(tag & 64);
      const prev = this.streams[id];
      if (++items > 64 || (this.upstream && (id >= 4 || (announce && prev)))) return fail();
      let layout = prev?.layout;
      if (announce) {
        const len = dv.getUint16(p, true);
        p += 2;
        if (delta || len > 1024 || p + len > input.length) return fail();
        const header = JSON.parse(decoder.decode(input.subarray(p, p + len)));
        p += len;
        if (!Array.isArray(header) || header.length !== 4) return fail();
        const [name, peer, compact, shape] = header;
        if (!(this.upstream && peer === null) && (typeof peer !== 'string' || !/^[a-f0-9]{20}$/.test(peer)))
          return fail();
        layout = compile(name, peer, compact, shape);
        if (this.upstream && definition(layout, '0'.repeat(20)).length > 1024) return fail();
      }
      if (!layout || (delta && !prev)) return fail();
      const { fields, flags, compact } = layout;
      let flagBits = 0;
      for (let i = 0; i < flags; i += 8) flagBits |= dv.getUint8(p++) << i;
      if (flagBits >>> 0 > mask(flags)) return fail();
      let changed = 0;
      if (delta) {
        for (let i = 0; i < fields; i += 8) changed |= dv.getUint8(p++) << i;
        if (changed >>> 0 > mask(fields)) return fail();
      } else changed = mask(fields);
      const numbers = delta ? prev!.numbers.slice() : new Array<number>(fields);
      for (let i = 0; i < fields; i++) {
        if (!(changed & (1 << i))) continue;
        const n = compact ? dv.getFloat32(p, true) : dv.getFloat64(p, true);
        if (!Number.isFinite(n)) return fail();
        numbers[i] = n;
        p += compact ? 4 : 8;
      }
      if (this.upstream && p !== input.length) return fail();
      const s = { id, layout, numbers, flags: flagBits };
      this.streams[id] = s;
      receive(s);
    }
  }
}

// A relay packs at most three variants per update, shared by every recipient.
// The prior sample is retained only for an exact baseline check. Receivers
// that missed a flush get a full value, never a delta against missing data.
export class MotionPacket {
  private first?: Uint8Array;
  private full?: Uint8Array;
  private delta?: Uint8Array;
  readonly id: number;
  constructor(
    readonly sample: Sample,
    slot: number,
    private readonly from: string,
    private readonly previous?: Sample,
  ) {
    this.id = slot * 4 + sample.id;
  }
  forPeer(last?: Sample) {
    const s = this.sample;
    if (last?.layout !== s.layout)
      return (this.first ??= pack(s, this.id, undefined, definition(s.layout, this.from)));
    if (last === this.previous) return (this.delta ??= pack(s, this.id, last));
    return (this.full ??= pack(s, this.id));
  }
}
