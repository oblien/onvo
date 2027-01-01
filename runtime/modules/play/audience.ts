import { randomBytes } from 'node:crypto';
import { Value } from '@sinclair/typebox/value';
import { Channels as schema } from './protocol.js';
import type { Audience, Channels, Group, Permission } from './contract.js';

export const defaultPermissions: Permission[] = ['admit', 'lock', 'mute', 'kick', 'ban'];
export const ownerPermissions: Permission[] = [...defaultPermissions, 'assign'];

export type RoomRestrictions = {
  groups: Group[];
  /** Seats omitted from the map receive no group traffic or media. */
  members: Record<
    string,
    { group: string; text?: 'off' | 'read' | 'write'; voice?: 'off' | 'listen' | 'speak' }
  >;
};
type Person = {
  grant: { id: string };
  spectator: boolean;
  permissions: Permission[];
  textMuted: boolean;
  voiceMuted: boolean;
  group: string | null;
  selectedVoice: 'room' | 'group';
};
type Room = { chat: boolean; voice: boolean; hostId: string };
const defaults: Channels = { groups: [], chat: 'room', voice: 'room', direct: false };
export function validChannels(c: Channels) {
  return Value.Check(schema, c) && new Set(c.groups.map((g) => g.id)).size === c.groups.length;
}

export class Audiences {
  channels: Channels;
  private managed?: RoomRestrictions;
  private scopes = new Map<string, string>();
  private privateScopes = new Map<string, string>();
  rulesOnly = false;
  constructor(channels = defaults, scopes?: Map<string, string>) {
    this.channels = channels;
    if (scopes) this.scopes = new Map(scopes);
    else this.configure(channels);
  }
  // Host groups belong to the room. A game's private rules and scopes expire with it.
  nextGame() {
    return new Audiences(this.channels, this.scopes);
  }
  checkpoint() {
    return {
      channels: this.channels, managed: this.managed, rulesOnly: this.rulesOnly,
      scopes: [...this.scopes], privateScopes: [...this.privateScopes],
    };
  }
  static recover(data: ReturnType<Audiences['checkpoint']>) {
    if (!validChannels(data.channels)) throw Error('Invalid saved channels');
    const result = new Audiences(data.channels, new Map(data.scopes));
    result.restrict(data.managed ?? null);
    result.rulesOnly = data.rulesOnly;
    result.privateScopes = new Map(data.privateScopes);
    return result;
  }

  get restricted() {
    return !!this.managed;
  }
  // Reusing a display id after removal must never reopen past documents or audio.
  private reconcile(groups: Group[], current: Map<string, string>) {
    return new Map(groups.map(({ id }) => [id, current.get(id) ?? randomBytes(10).toString('hex')]));
  }
  configure(channels: Channels) {
    this.channels = channels;
    this.scopes = this.reconcile(channels.groups, this.scopes);
  }
  restrict(rules: RoomRestrictions | null) {
    if (rules) {
      const known = new Set(rules.groups.map((g) => g.id));
      if (
        !validChannels({ ...defaults, groups: rules.groups }) ||
        Object.keys(rules.members).length > 16 ||
        Object.values(rules.members).some(
          (m) =>
            !known.has(m.group) ||
            !['off', 'read', 'write'].includes(m.text ?? 'write') ||
            !['off', 'listen', 'speak'].includes(m.voice ?? 'speak'),
        )
      )
        throw Error('Invalid room restrictions');
    }
    this.privateScopes = this.reconcile(rules?.groups ?? [], this.privateScopes);
    this.managed = rules ? structuredClone(rules) : undefined;
  }
  // Signal fan-out only needs a partition key. Avoid building a whole
  // permissions object or scanning group labels for every player pair.
  scope(seat: Person) {
    if (this.managed) {
      const id = this.managed.members[seat.grant.id]?.group;
      return id ? (this.privateScopes.get(id) ?? null) : null;
    }
    return seat.group ? (this.scopes.get(seat.group) ?? null) : null;
  }
  for(room: Room, seat: Person): Audience {
    const id = seat.grant.id,
      c = this.channels;
    const rights = this.managed?.members[id];
    const group =
      (this.managed?.groups ?? c.groups).find((g) => g.id === (this.managed ? rights?.group : seat.group)) ??
      null;
    const scope = this.scope(seat);
    const text = room.chat && rights?.text !== 'off';
    const roomChat = text && !this.managed && c.chat !== 'group';
    const groupChat = text && !!scope && (!!this.managed || c.chat !== 'room');
    const mode = this.managed ? 'group' : c.voice === 'choice' ? seat.selectedVoice : c.voice;
    const voice = !room.voice || rights?.voice === 'off' || (mode === 'group' && !scope) ? null : mode;
    return {
      managed: !!this.managed,
      group,
      scope,
      roomChat,
      groupChat,
      direct: roomChat && c.direct && !seat.spectator,
      canChat: (roomChat || groupChat) && !seat.textMuted && rights?.text !== 'read' && !seat.spectator,
      voice,
      canSpeak: !!voice && !seat.voiceMuted && !seat.spectator && rights?.voice !== 'listen',
      permissions: room.hostId === id ? ownerPermissions : seat.permissions,
      rulesOnly: this.rulesOnly,
    };
  }
}

/** Room-owned media. Only a new writer or a change of access rotates a channel. */
export class VoiceChannels {
  readonly instance = randomBytes(10).toString('hex');
  private serial = 0;
  private active = new Map<string, number>();
  private issued = new Set<number>();
  constructor(
    private prefix: string,
    private retire?: (name: string) => void,
  ) {}
  name(revision: number) {
    return this.prefix + '-' + this.instance + '-' + revision;
  }
  revision(access: Audience) {
    if (!access.voice) return -1;
    const key = access.voice === 'room' ? 'room' : access.scope!;
    let rev = this.active.get(key);
    if (rev === undefined) {
      rev = this.serial++;
      this.active.set(key, rev);
    }
    return rev;
  }
  grant(revision: number) {
    this.issued.add(revision);
  }
  isIssued(revision: number) {
    return this.issued.has(revision);
  }
  revoke(revision: number | undefined) {
    if (revision === undefined || !this.issued.delete(revision)) return;
    for (const [key, rev] of this.active) if (rev === revision) this.active.delete(key);
    this.retire?.(this.name(revision));
  }
  prune(live: Set<number>) {
    for (const [key, rev] of this.active)
      if (!live.has(rev)) {
        this.active.delete(key);
        this.revoke(rev);
      }
  }
}
