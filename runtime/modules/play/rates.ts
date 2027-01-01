import { benefits } from './room-policy.js';
import type { RoomRates } from './contract.js';

export type Profiles = Record<'free' | 'plus', RoomRates>;
const defaults: Profiles = { free: benefits.free.rates, plus: benefits.plus.rates };
const ceilings: RoomRates = { playerHz: 30, roomHz: 480, playerEvents: 60, roomEvents: 960 };

export function roomProfiles(setting = process.env.ONVO_ROOM_RATES): Profiles {
  const profiles: Profiles = { free: { ...defaults.free }, plus: { ...defaults.plus } };
  const invalid = () => {
    throw Error('Invalid ONVO_ROOM_RATES');
  };
  const data = setting ? JSON.parse(setting) : defaults;
  if (!data || typeof data !== 'object' || Array.isArray(data)) invalid();
  for (const [tier, overrides] of Object.entries(data)) {
    if (tier !== 'free' && tier !== 'plus') return invalid();
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return invalid();
    for (const [key, n] of Object.entries(overrides)) {
      const k = key as keyof RoomRates;
      if (!Object.hasOwn(ceilings, k) || !Number.isInteger(n) || n < 1 || n > ceilings[k]) invalid();
      profiles[tier][k] = n;
    }
  }
  return profiles;
}

// Each budget allows a small synchronized burst. Tokens refill continuously,
// with no boundary spike and no timer per player. Shared by all seats of one
// subject in a room, including a resumed seat.
class Bucket {
  private at = 0;
  private tokens: number;
  private readonly burst: number;
  constructor(
    private readonly rate: number,
    burstMs: number,
  ) {
    this.tokens = this.burst = Math.max(1, Math.ceil((rate * burstMs) / 1000));
  }
  ready(now: number) {
    this.tokens = Math.min(this.burst, this.tokens + (Math.max(0, now - this.at) * this.rate) / 1000);
    this.at = now;
    return this.tokens >= 1;
  }
  spend() {
    this.tokens--;
  }
}
class Budget {
  readonly movement: Bucket;
  readonly events: Bucket;
  last = 0;
  constructor(r: RoomRates, room = false) {
    // At 15 Hz a 32 ms flush plus network jitter can move two consecutive
    // samples across a tick. Absorb the jitter without changing refill rates.
    this.movement = new Bucket(room ? r.roomHz : r.playerHz, room ? 200 : 150);
    this.events = new Bucket(room ? r.roomEvents : r.playerEvents, room ? 200 : 100);
  }
}
export class RoomBudget {
  private readonly room: Budget;
  private readonly players = new Map<string, Budget>();
  private nextSweep = 0;
  constructor(readonly rates: RoomRates) {
    this.room = new Budget(rates, true);
  }
  take(subject: string, kind: 'movement' | 'events', now = performance.now()) {
    let p = this.players.get(subject);
    if (!p) this.players.set(subject, (p = new Budget(this.rates)));
    p.last = now;
    if (!p[kind].ready(now) || !this.room[kind].ready(now)) return false;
    p[kind].spend();
    this.room[kind].spend();
    return true;
  }
  sweep(now: number) {
    // Idle buckets have fully refilled by two seconds. Sweep the map at
    // most once per second without delaying enforcement or adding timers.
    if (!this.players.size || now < this.nextSweep) return;
    this.nextSweep = now + 1000;
    for (const [id, p] of this.players) if (now - p.last > 2000) this.players.delete(id);
  }
}
