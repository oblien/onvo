import { Type as T, type Static, type TProperties } from '@sinclair/typebox';
import { Reaction } from '../../lib/reactions.js';

const object = <P extends TProperties>(fields: P) => T.Object(fields, { additionalProperties: false });
const name = T.String({ minLength: 1, maxLength: 48, pattern: '\\S' });
const code = T.Optional(T.String({ minLength: 4, maxLength: 32, pattern: '^[a-zA-Z0-9_-]+$' }));
const member = T.String({ minLength: 1, maxLength: 64 });
const value = T.Boolean();

export const CollectionName = T.String({ pattern: '^[a-z][a-z0-9_-]{0,31}$' });
const writeRule = T.Union([
  T.Literal('owner'),
  T.Literal('all'),
  T.Literal('host'),
  T.Literal('player'),
  T.Literal('group'),
]);
export const OwnerId = T.String({ pattern: '^[a-f0-9]{32}$' });
const Scope = T.String({ pattern: '^[a-f0-9]{20}$' });
export const RoomAccess = object({
  generation: T.Optional(T.Integer({ minimum: 1 })),
  ownerId: OwnerId,
  spectator: value,
  host: value,
  write: writeRule,
  scope: T.Optional(Scope),
});
export type RoomAccess = Static<typeof RoomAccess>;
export const Collections = T.Array(
  object({
    name: CollectionName,
    write: writeRule,
  }),
  {
    maxItems: 8,
    description:
      'Room-readable JSON collections. owner binds each key to its creator, all permits collaborative edits, host follows host transfer, player allows one key per player matching their ownerId. group isolates reads, writes and notifications to the current group.',
  },
);
export type Collection = Static<typeof Collections>[number];
export const DataRequest = object({
  collection: CollectionName,
  scope: T.Optional(Scope),
  change: T.Optional(
    object({
      key: T.String({ pattern: '^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$' }),
      revision: T.Union([T.String({ maxLength: 36 }), T.Null()]),
    }),
  ),
});
export type DataRequest = Static<typeof DataRequest>;

export const GroupId = T.String({ pattern: '^[a-z][a-z0-9_-]{0,23}$' });
export const Group = object({
  id: GroupId,
  label: T.String({ minLength: 1, maxLength: 32, pattern: '\\S' }),
});
export const Permissions = T.Array(
  T.Union([
    T.Literal('admit'),
    T.Literal('lock'),
    T.Literal('mute'),
    T.Literal('kick'),
    T.Literal('ban'),
    T.Literal('assign'),
  ]),
  { maxItems: 6, uniqueItems: true },
);
export const Channels = object({
  groups: T.Array(Group, { maxItems: 16 }),
  chat: T.Union([T.Literal('room'), T.Literal('group'), T.Literal('both')]),
  voice: T.Union([T.Literal('room'), T.Literal('group'), T.Literal('choice')]),
  direct: value,
  range: T.Optional(T.Number({ minimum: 1, maximum: 1000000 })),
});
const voiceChannel = T.Union([T.Literal('room'), T.Literal('group')]);
export const Audience = object({
  managed: value,
  group: T.Union([T.Null(), Group]),
  scope: T.Union([T.Null(), Scope]),
  roomChat: value,
  groupChat: value,
  direct: value,
  canChat: value,
  voice: T.Union([T.Null(), voiceChannel]),
  canSpeak: value,
  permissions: Permissions,
  rulesOnly: value,
});
const assignment = { member, group: T.Union([GroupId, T.Null()]) };
const moderation = { member, value, permissions: T.Optional(Permissions) };
const mute = { member, value, medium: T.Optional(T.Union([T.Literal('text'), T.Literal('voice')])) };
export const Country = T.String({ pattern: '^[A-Za-z]{2}$' });
export const RoomProfile = object({
  at: T.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
  country: T.Union([Country, T.Null()]),
  gender: T.Optional(T.Union([T.Literal('male'), T.Literal('female')])),
});
export type RoomProfile = Static<typeof RoomProfile>;
export const Countries = T.Array(Country, {
  maxItems: 249,
  uniqueItems: true,
  description:
    'ISO 3166-1 alpha-2 countries allowed for new players and spectators. An empty list allows all.',
});
export const GuestName = T.String({
  minLength: 1,
  maxLength: 24,
  description: 'Room-local nickname for a guest or a hidden account.',
});
const Anonymous = T.Optional(T.Boolean({
  description: 'Hide the signed-in profile and gender. Country is visible only when public. Permissions and plan stay the same.',
}));
export const Create = object({
  guestName: T.Optional(GuestName),
  anonymous: Anonymous,
  allowGuests: T.Optional(T.Boolean({ description: 'Allow signed-out guests if the release permits it. Signed-in players can always hide their profiles.' })),
  allowedCountries: T.Optional(Countries),
  channels: T.Optional(Channels),
  name: T.Optional(name),
  capacity: T.Optional(T.Integer({ minimum: 1, maximum: 16 })),
  listed: T.Optional(T.Boolean()),
  requiresApproval: T.Optional(T.Boolean()),
  chat: T.Optional(T.Boolean()),
  voice: T.Optional(
    T.Boolean({
      description:
        'Enable voice for everyone when included in the room plan. On by default for Plus. A Free host can apply verified Plus later.',
    }),
  ),
  code,
});
export const Join = object({
  guestName: T.Optional(GuestName),
  anonymous: Anonymous,
  code,
  spectator: T.Optional(T.Boolean()),
});
export const Empty = object({});
export const Auth = object({
  v: T.Literal(1),
  type: T.Literal('auth'),
  ticket: T.String({ maxLength: 128 }),
  motion: T.Optional(T.Literal(1)),
  handoff: T.Optional(T.Literal(1)),
});

const op = <N extends string, P extends TProperties>(name: N, fields: P) =>
  object({
    v: T.Literal(1),
    id: T.String({ pattern: '^[1-9][0-9]{0,13}$' }),
    type: T.Literal(name),
    ...fields,
  });
export const Signal = object({
  v: T.Literal(1),
  type: T.Literal('signal'),
  scope: T.Optional(Scope),
  name: T.String({ pattern: '^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$' }),
  data: T.Unknown(),
});
export type Signal = Static<typeof Signal>;
/** The ID that the room gave a message. */
const messageId = T.String({ pattern: '^[0-9a-f]{20}$' });
/** Who reads it, for a message and for everything about one. */
const readers = {
  channel: T.Optional(T.Union([voiceChannel, T.Literal('direct')])),
  to: T.Optional(member),
  scope: T.Optional(Scope),
};
export const Command = T.Union([
  op('event', {
    name: T.String({ pattern: '^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$' }),
    data: T.Unknown(),
    to: T.Optional(member),
  }),
  op('selectVoice', { channel: voiceChannel }),
  op('channels', { channels: Channels }),
  op('assign', assignment),
  op('chat', {
    ...readers,
    text: T.String({ minLength: 1, maxLength: 500, pattern: '\\S' }),
    reply: T.Optional(messageId),
  }),
  // Null takes the reaction back.
  op('react', { ...readers, message: messageId, emoji: T.Union([Reaction, T.Null()]) }),
  op('state', { state: T.Unknown(), expectedVersion: T.Integer({ minimum: 0 }) }),
  op('ready', { value }),
  op('lock', { value }),
  op('listed', { value }),
  op('approval', { value }),
  op('countries', { countries: Countries }),
  op('decide', { request: member, value }),
  op('role', { member, role: T.Union([T.Null(), name]) }),
  op('mute', mute),
  op('moderator', moderation),
  op('ban', { member }),
  op('unban', { member }),
  op('chatPolicy', { value }),
  op('voicePolicy', { value }),
  op('voice', {}),
  op('kick', { member }),
  op('transfer', { member }),
  op('leave', {}),
  op('end', {}),
]);
export type Command = Static<typeof Command>;

// Only owner and moderator operations cross the REST and MCP control surface.
// Keep media, chat, arbitrary events and credentials on their original paths.
export const Control = object({
  action: T.Union([
    object({ type: T.Literal('lock'), value }),
    object({ type: T.Literal('listed'), value }),
    object({ type: T.Literal('approval'), value }),
    object({ type: T.Literal('countries'), countries: Countries }),
    object({ type: T.Literal('decide'), request: member, value }),
    object({ type: T.Literal('chatPolicy'), value }),
    object({ type: T.Literal('voicePolicy'), value }),
    object({ type: T.Literal('channels'), channels: Channels }),
    object({ type: T.Literal('assign'), ...assignment }),
    object({ type: T.Literal('mute'), ...mute }),
    object({ type: T.Literal('moderator'), ...moderation }),
    object({ type: T.Literal('role'), member, role: T.Union([T.Null(), name]) }),
    ...(['kick', 'ban', 'unban', 'transfer'] as const).map((type) =>
      object({ type: T.Literal(type), member }),
    ),
    object({ type: T.Literal('end') }),
  ]),
});
