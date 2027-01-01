import { dayMs } from '../definitions.js';
import { randomUUID } from 'node:crypto';
import { Type as T, type Static } from '@sinclair/typebox';

// This file also runs in isolated room workers. No account IDs, room codes,
// grant tokens, names, profiles or gameplay state appear in this contract.
const uuid = T.String({ pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' });
const release = {
  game: T.String({ pattern: '^(?!link_[a-f0-9]{40}$)[a-z0-9][a-z0-9_-]{0,62}$' }),
  version: T.Integer({ minimum: 1, maximum: 2147483647 }),
  linked: T.Boolean(),
};
const revision = T.Integer({ minimum: -1, maximum: Number.MAX_SAFE_INTEGER });
const strict = { additionalProperties: false };
export const RoomPolicyKey = T.String({ pattern: '^r1-[a-f0-9]{64}$' });
export const RoomRelease = T.Object({ ...release, revision, consentRequired: T.Optional(T.Literal(true)) }, strict);
export type RoomRelease = Static<typeof RoomRelease>;
export const RoomPoll = T.Object(
  {
    consumer: uuid,
    revision,
    enabled: T.Boolean(),
    ack: T.Optional(uuid),
  },
  strict,
);
export type RoomPoll = Static<typeof RoomPoll>;
const RoomEvent = T.Object(
  {
    ...release,
    kind: T.Union([
      T.Literal('room.create'),
      T.Literal('room.join'),
      T.Literal('room.reconnect'),
      T.Literal('room.leave'),
      T.Literal('room.switch'),
      T.Literal('room.closed'),
    ]),
    id: uuid,
    actor: uuid,
    session: uuid,
    at: T.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
    guest: T.Boolean(),
    // Private internal handoff only. The API removes this before ingestion.
    roomPolicy: T.Optional(RoomPolicyKey),
    roomRole: T.Union([T.Literal('host'), T.Literal('player'), T.Literal('spectator')]),
    roomAccess: T.Union([T.Literal('public'), T.Literal('private'), T.Literal('restricted')]),
    roomPlayers: T.Integer({ minimum: 0, maximum: 16 }),
    roomGeneration: T.Integer({ minimum: 0, maximum: 2147483647 }),
    roomWaitMs: T.Optional(T.Integer({ minimum: 0, maximum: dayMs })),
  },
  strict,
);
export type RoomEvent = Static<typeof RoomEvent>;
const batch = 128;
export const RoomPage = T.Array(RoomEvent, { maxItems: batch });
export type RoomObservation = RoomRelease & { session: string; started: boolean };

// Bounded at-least-once handoff. One API reader owns the current prefix,
// acknowledged with its last event ID only after the sink accepts it.
// A failed writer or an ambiguous HTTP reply can repeat those same IDs.
export class RoomBuffer {
  private queue: RoomEvent[] = [];
  private delivery?: { consumer: string; until: number; count: number };
  private until = 0;
  private revision = -1;
  private dropped = 0;
  private paused = 0;

  metrics() {
    return { pending: this.queue.length, dropped: this.dropped, paused: this.paused };
  }

  private clear() {
    this.paused += this.queue.length;
    this.queue.length = 0;
    this.delivery = undefined;
    this.until = 0;
  }

  // A verified, policy-enabled create can precede this worker's first poll.
  start(release: RoomRelease, now = Date.now()): RoomObservation | undefined {
    if (release.revision < this.revision) return;
    if (this.until < now || release.revision > this.revision) this.clear();
    this.revision = release.revision;
    this.until = now + 60_000;
    return { ...release, session: randomUUID(), started: false };
  }

  enabled(room: RoomObservation, now = Date.now()) {
    return now < this.until && room.revision === this.revision;
  }

  add(event: RoomEvent) {
    if (this.queue.length < 2048) this.queue.push(event);
    else this.dropped++;
  }

  read({ ack, consumer, revision, enabled }: RoomPoll, now = Date.now()): RoomEvent[] {
    if (revision < this.revision) return [];
    // A changed policy or lost control-plane lease must never replay old
    // events after a disabled period. New sessions use the new revision.
    if (!enabled || this.until <= now || revision !== this.revision) this.clear();
    this.revision = revision;
    if (!enabled) return [];
    this.until = now + 60_000;
    const pending = this.delivery;
    if (pending && pending.consumer !== consumer && pending.until > now) return [];
    if (pending && pending.consumer === consumer && ack && this.queue[pending.count - 1]?.id === ack)
      this.queue.splice(0, pending.count);
    const count = Math.min(batch, this.queue.length);
    this.delivery = count ? { consumer, count, until: now + 10_000 } : undefined;
    return this.queue.slice(0, count);
  }
}
