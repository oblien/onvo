import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIPv4 } from 'node:net';

// Only the voice controller's fresh private addresses can become LiveKit
// admin destinations. Gateways share the worker HTTP credential, so that
// credential alone must not be sufficient to install a route.
export type MediaRoutes = { at: number; addresses: string[] };
export const recentMedia = (at: number, now: number) =>
  Number.isSafeInteger(at) && at > 0 && at >= now - 20_000 && at <= now + 5_000;

const signature = (fleet: string, key: string, raw: string) =>
  createHmac('sha256', key)
    .update('onvo/media-routes/v1/' + fleet + '\n' + raw)
    .digest();

function checked(values: unknown): string[] {
  if (
    !Array.isArray(values) ||
    values.length > 100 ||
    !values.every((ip) => typeof ip === 'string' && isIPv4(ip) && ip.startsWith('10.')) ||
    new Set(values).size !== values.length
  )
    throw Error('Invalid media fleet members');
  return values;
}

// The standalone room service also consumes voice.ts. Keep this wire module
// independent of the platform's fleet registry and worker pool.
type MediaSource = {
  published: number;
  slots: readonly {
    phase: string; accepting?: boolean; noticeAt?: number; maintenance?: boolean;
    missingSince?: number; pressure?: number; ip?: string;
  }[];
};
export function signMediaRoutes(source: MediaSource, fleet: string, secret: string, now: number) {
  if (!recentMedia(source.published, now)) return;
  const addresses = checked(
    source.slots
      .filter(
        (s) =>
          s.phase === 'ready' &&
          s.accepting &&
          !s.noticeAt &&
          !s.maintenance &&
          s.missingSince === undefined &&
          Number.isFinite(s.pressure),
      )
      .map((s) => s.ip),
  );
  const raw = source.published + ':' + addresses.join(',');
  return signature(fleet, secret, raw).toString('hex') + '.' + raw;
}

export function readMediaRoutes(value: string, fleet: string, secret: string, now: number): MediaRoutes {
  if (value.length > 1800 || !/^[a-f0-9]{64}\.\d+:[0-9.,]*$/.test(value)) throw Error('Invalid media routes');
  const raw = value.slice(65);
  if (!timingSafeEqual(Buffer.from(value.slice(0, 64), 'hex'), signature(fleet, secret, raw)))
    throw Error('Invalid media route signature');
  const [stamp, list] = raw.split(':');
  const at = Number(stamp);
  if (!recentMedia(at, now)) throw Error('Expired media routes');
  return { at, addresses: checked(list ? list.split(',') : []) };
}
