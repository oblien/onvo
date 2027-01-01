import type { Json } from './index.js';

export const storageLimits = Object.freeze({ keys: 64, document: 131072, bucket: 262144, roomBucket: 1048576, depth: 32 });
export interface DocumentMeta {
  key: string;
  revision: string;
  bytes: number;
  updated_at: string;
}
export type GameDocument<T extends Json = Json> = DocumentMeta & { value: T };
export type RoomDocumentMeta = DocumentMeta & { owner: string };
export type RoomDocuments = WritableDocuments<RoomDocumentMeta>;
export interface ReadableDocuments<M extends DocumentMeta = DocumentMeta> {
  /** A missing document is null. A stored JSON null is a document with value: null. */
  get<T extends Json = Json>(key: string): Promise<(M & { value: T }) | null>;
  list(): Promise<M[]>;
}
export interface WritableDocuments<M extends DocumentMeta = DocumentMeta> extends ReadableDocuments<M> {
  /** Pass null only to create. An existing key requires its current revision. */
  set(key: string, value: Json, revision: string | null): Promise<M>;
  delete(key: string, revision: string): Promise<{ ok: true }>;
}
export interface GameStorage extends WritableDocuments {
  readonly mode: 'account' | 'device';
}

type Request = <T>(suffix: string, method: 'GET' | 'PUT' | 'DELETE', body?: object) => Promise<T>;

function invalid(): never {
  throw Object.assign(new Error('validation_failed'), { code: 'validation_failed' });
}
export function checkKey(key: unknown): asserts key is string {
  if (typeof key !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(key)) invalid();
}
export function checkRevision(revision: unknown): asserts revision is string {
  if (
    typeof revision !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(revision)
  )
    invalid();
}

// Reject values that JSON.stringify would silently coerce or omit. Track the
// size while walking so repeated object references cannot expand unboundedly.
export function documentBytes(value: unknown): number {
  const encoder = new TextEncoder();
  let budget = storageLimits.document as number;
  function consume(n: number) {
    budget -= n;
    if (budget < 0) invalid();
  }
  function visit(v: unknown, depth: number) {
    if (depth > storageLimits.depth) invalid();
    if (v === null || typeof v === 'boolean' || typeof v === 'string' || typeof v === 'number') {
      if (typeof v === 'number' && !Number.isFinite(v)) invalid();
      if (typeof v === 'string' && v.length > budget) invalid();
      consume(encoder.encode(JSON.stringify(v)).length);
      return;
    }
    if (typeof v !== 'object') invalid();
    const array = Array.isArray(v);
    if (!array && Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null)
      invalid();
    consume(2);
    if (array) {
      consume(Math.max(0, v.length - 1));
      for (const item of v) visit(item, depth + 1);
    } else {
      const keys = Object.keys(v);
      consume(Math.max(0, keys.length - 1));
      for (const key of keys) {
        if (key.length > budget) invalid();
        consume(encoder.encode(JSON.stringify(key)).length + 1);
        visit((v as Record<string, unknown>)[key], depth + 1);
      }
    }
  }
  visit(value, 0);
  return storageLimits.document - budget;
}

export function readers<M extends DocumentMeta = DocumentMeta>(request: Request): ReadableDocuments<M> {
  return {
    async list() {
      return (await request<{ items: M[] }>('', 'GET')).items;
    },
    async get<T extends Json = Json>(key: string) {
      checkKey(key);
      return (await request<{ document: (M & { value: T }) | null }>('/' + key, 'GET')).document;
    },
  };
}
export function writers<M extends DocumentMeta = DocumentMeta>(request: Request): WritableDocuments<M> {
  return {
    ...readers<M>(request),
    async set(key, value, revision) {
      checkKey(key);
      if (revision !== null) checkRevision(revision);
      documentBytes(value);
      return request<M>('/' + key, 'PUT', { value, revision });
    },
    async delete(key, revision) {
      checkKey(key);
      checkRevision(revision);
      return request<{ ok: true }>('/' + key, 'DELETE', { revision });
    },
  };
}
