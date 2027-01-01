import { checkKey, checkRevision, documentBytes, storageLimits } from '../../src/storage.ts';
import { createPlatform } from '../../src/platform.ts';

// IndexedDB serializes read/write transactions across tabs. Keep the same
// revision and quota rules as account saves, even in an offline preview.
function deviceDocuments(bucket) {
  function run(write, key, decide) {
    return new Promise((resolve, reject) => {
      const unavailable = () => reject(Error('storage_unavailable'));
      const open = indexedDB.open('onvo-game-documents', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('documents');
      open.onerror = unavailable;
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('documents', write ? 'readwrite' : 'readonly');
        db.close();
        const store = tx.objectStore('documents');
        const read = key
          ? store.get([bucket, key])
          : store.getAll(IDBKeyRange.bound([bucket, ''], [bucket, '\uffff']));
        let result;
        read.onsuccess = () => {
          try {
            result = decide(read.result, store);
          } catch (error) {
            tx.abort();
            reject(error);
          }
        };
        tx.oncomplete = () => resolve(result);
        tx.onabort = unavailable;
      };
    });
  }
  async function mutate(key, value, revision, remove) {
    checkKey(key);
    if (remove || revision !== null) checkRevision(revision);
    const bytes = remove ? 0 : documentBytes(value);
    return run(true, null, (items, store) => {
      const prior = items.find((item) => item.key === key);
      if ((prior?.revision ?? null) !== revision) throw Error('conflict');
      if (remove) {
        store.delete([bucket, key]);
        return { ok: true };
      }
      const total = items.reduce((sum, item) => sum + item.bytes, 0);
      if (
        (!prior && items.length >= storageLimits.keys) ||
        total - (prior?.bytes ?? 0) + bytes > storageLimits.bucket
      )
        throw Error('quota_exceeded');
      const meta = { key, revision: crypto.randomUUID(), bytes, updated_at: new Date().toISOString() };
      store.put({ ...meta, value }, [bucket, key]);
      return meta;
    });
  }
  return {
    list: () => run(false, null, (items) => items.map(({ value, ...meta }) => meta)),
    get(key) {
      checkKey(key);
      return run(false, key, (item) => item ?? null);
    },
    set: (key, value, revision) => mutate(key, value, revision, false),
    delete: (key, revision) => mutate(key, null, revision, true),
  };
}

// A mounted game cannot choose the API endpoint, owner, game, namespace or
// credentials. Failed account writes must never turn into device-only saves.
export function gameDocuments(options, client, account) {
  const { game, firstParty, endpoint, solo } = options;
  // A play link has its own local saves. Never grant a pre-release build
  // access to account saves from the Store.
  const preview = !!solo || location.protocol === 'file:' || /^link_[a-f0-9]{40}$/.test(game.game);
  const remote = !preview && (firstParty || !!endpoint || !!options.getToken);
  const cloud = remote && account;
  const name = preview ? 'preview:' + (game.version ?? 'offline') : firstParty ? 'guest' : 'standalone';
  const device = deviceDocuments(JSON.stringify([name, game.game]));
  const shared = remote
    ? createPlatform({ endpoint: endpoint ?? location.origin + '/v3' }).shared(game.game)
    : null;
  let active = 0,
    start = 0,
    count = 0;
  return {
    mode: cloud ? 'account' : 'device',
    async command({ op, key, value, revision, scope, collection }, room) {
      const now = performance.now();
      if (now - start >= 1000) {
        start = now;
        count = 0;
      }
      if (++count > 12 || active >= 4) throw Error('rate_limited');
      active++;
      try {
        if (scope === 'room' && (!room || room.getSnapshot().status !== 'connected')) throw Error('offline');
        if (scope === 'room' && (op === 'sharedGet' || op === 'sharedList')) throw Error('invalid_command');
        if (op === 'sharedList') return shared ? await shared.list() : [];
        if (op === 'sharedGet') {
          checkKey(key);
          return shared ? await shared.get(key) : null;
        }
        const invoke = ({ storage }) => {
          switch (op) {
            case 'list':
              return storage.list();
            case 'get':
              return storage.get(key);
            case 'set':
              return storage.set(key, value, revision);
            case 'delete':
              return storage.delete(key, revision);
            default:
              throw Error('invalid_command');
          }
        };
        if (scope === 'room') return await invoke({ storage: room.roomData(collection) });
        return await (cloud ? client(invoke) : invoke({ storage: device }));
      } catch (error) {
        const code = error?.code || error?.message;
        const safe = [
          'offline',
          'group_changed',
          'suspended',
          'conflict',
          'quota_exceeded',
          'rate_limited',
          'validation_failed',
          'unauthorized',
          'forbidden',
          'not_found',
          'session_changed',
          'account_required',
          'invalid_command',
        ];
        throw Error(safe.includes(code) ? code : 'storage_unavailable');
      } finally {
        active--;
      }
    },
  };
}
