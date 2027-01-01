import { Type as T } from '@sinclair/typebox';
import { Collections, Countries, Country } from './protocol.js';

// Shared between the gateway and the standalone worker. Keep the worker
// independent of the catalog, account database and bearer credentials.
export const RoomListing = T.Object(
  {
    allowGuests: T.Optional(T.Boolean()),
    creatorCountry: T.Union([Country, T.Null()]),
    allowedCountries: Countries,
    id: T.String(),
    name: T.String(),
    capacity: T.Integer(),
    occupied: T.Integer(),
    playing: T.Integer(),
    listed: T.Boolean(),
    requiresApproval: T.Boolean(),
    requiresCode: T.Boolean(),
    locked: T.Boolean(),
  },
  { additionalProperties: false },
);

// Public Store IDs only. Never expose a private link to the room.
const game = T.String({ pattern: '^(?!link_[a-f0-9]{40}$)[a-z0-9][a-z0-9_-]{0,62}$' });
const version = T.Integer({ minimum: 1, maximum: 2147483647 });
const generation = T.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
export const ChooseGame = T.Object({ game, generation }, { additionalProperties: false });
export const RoomGame = T.Object({ game, version, generation }, { additionalProperties: false });
export const ResolvedRoom = T.Union([
  T.Object({ ...RoomGame.properties, room: T.Optional(RoomListing) }, { additionalProperties: false }),
  T.Object(
    {
      game: T.Null(),
      version: T.Null(),
      generation: T.Literal(0),
      room: RoomListing,
    },
    { additionalProperties: false },
  ),
]);

// A caller may choose a game, never its policies or build. Only an authenticated
// gateway can submit the resolved immutable release to the room's single writer.
export const SwitchRelease = T.Object(
  {
    ...RoomGame.properties,
    scope: T.String({ pattern: '^[a-f0-9]{64}$' }),
    capacity: T.Integer({ minimum: 1, maximum: 16 }),
    minPlayers: T.Integer({ minimum: 1, maximum: 16 }),
    guests: T.Boolean(),
    collections: Collections,
  },
  { additionalProperties: false },
);
