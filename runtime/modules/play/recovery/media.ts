import { createHmac, timingSafeEqual } from 'node:crypto';

// Each audience has a unique name. Persist it before its first grant, then
// remove it only after the SFU confirms deletion or absence. An old writer
// cannot mutate the next worker's ledger even if its HTTP requests arrive late.
export const maxMediaRecords = 8192;
export function validMediaName(shard: string, value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 128 &&
    /^[a-f0-9]{4}$/.test(shard) &&
    new RegExp('^onvo-[a-z0-9_-]{1,64}-' + shard + '[a-f0-9]{16}(?:-[a-f0-9]{20})?-[0-9]{1,16}$').test(value)
  );
}

export type MediaLedger = {
  restore(): Promise<string[]>;
  record(name: string): Promise<void>;
  clear(name: string): Promise<void>;
};

export function mediaLedger(
  shard: string,
  token: string,
  valid: () => boolean,
  post: (path: string, body: object) => Promise<Response>,
): MediaLedger {
  const mac = (name: string) =>
    createHmac('sha256', token)
      .update('media-ledger/v1/' + name)
      .digest();
  const request = async (body: object) => {
    if (!valid()) throw Error('Expired checkpoint lease');
    const response = await post('media', body);
    if (!response.ok || !valid()) {
      await response.body?.cancel();
      throw Error('Media checkpoint unavailable');
    }
    return response;
  };
  return {
    async restore() {
      const rows: unknown = await (await request({ op: 'read' })).json();
      if (!Array.isArray(rows) || rows.length % 2 !== 0 || rows.length > 2 * maxMediaRecords)
        throw Error('Invalid media checkpoint');
      const names: string[] = [];
      for (let i = 0; i < rows.length; i += 2) {
        const name = rows[i],
          signature = rows[i + 1];
        if (
          !validMediaName(shard, name) ||
          typeof signature !== 'string' ||
          !/^[a-f0-9]{64}$/.test(signature) ||
          !timingSafeEqual(mac(name), Buffer.from(signature, 'hex'))
        )
          throw Error('Invalid media checkpoint signature');
        names.push(name);
      }
      return names;
    },
    async record(name) {
      if (!validMediaName(shard, name)) throw Error('Invalid media checkpoint name');
      await request({ op: 'add', name, signature: mac(name).toString('hex') });
    },
    async clear(name) {
      await request({ op: 'clear', name });
    },
  };
}
