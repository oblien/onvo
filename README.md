# ONVO · Multiplayer for games

Add online rooms, voice and text chat, and shared game state to your game. Keep your own accounts, rules and UI.

Players can find a room, join friends, spectate, send reactions and pick up the current game state when they reconnect. You control who gets in and what each player can do.

1. **[Deploy on Oblien](docs/oblien.md)** · Recommended. Run the room server on a private VM and plan capacity with the same scaling rules ONVO uses.
2. **[Self-host](docs/self-hosted.md)** · Run the same engine on your own Node.js server or in Docker.

Both paths support [voice chat through LiveKit](docs/voice.md). Rooms, text chat and game state work without a media server. For a game already published on ONVO, see [custom domains and ONVO sign-in](docs/custom-domains.md).

## Try it with two players

In your game project, use Node.js 24 and npm.

```sh
npm install onvo-multiplayer
npx onvo demo
```

Open the printed URL in two tabs. Start a room in the first. Refresh and join in the second. Send a message, then click **Add point** as the host. Both players see the score change. The demo creates two local identities and needs no credentials.

From the SDK checkout, run `npm ci` and `npm run demo`. To use a local build in another project, run `npm pack` here. In your game project run `npm install /path/to/onvo-multiplayer-0.0.1.tgz`. For a different version use the filename printed by `npm pack`.

Run `npx onvo` to see the available commands.

## Build with a coding agent

Give your agent this prompt in a project with the SDK installed.

> Run `npx onvo guide`. Add a two-player room to this game using our current sign-in and UI. Sync the score, add text chat and enable opt-in voice if LiveKit is configured. Test it with two players. Prepare an Oblien deployment plan and leave provisioning for me.

| Command | Result |
| --- | --- |
| `npx onvo guide` | Print the [integration skill](skills/onvo-multiplayer/SKILL.md) with the setup and verification steps. |
| `npx onvo check --json` | Test the installed SDK with two local clients. Get a nonzero exit code and the failing step if anything breaks. |
| `npx onvo demo` | Run the demo directly from the installed SDK. |
| `npx onvo init my-room` | Copy the editable demo to a new folder. Run `node my-room/site.mjs` to start it. |

Agents can also start from [llms.txt](llms.txt). The check uses a temporary server on loopback. Verify your actual game and voice separately.

## Choose a module

| Module | What it does |
| --- | --- |
| `onvo-multiplayer` | Find, create and join rooms. Send events and chat. Subscribe to game state. |
| `onvo-multiplayer/voice` | Listen, control the mic, select an input and mute a player locally. |
| `onvo-multiplayer/server` | Grant access to your players, revoke a session or run a room server. |
| `onvo-multiplayer/oblien` | Prepare a private VM and plan capacity with the Oblien SDK. |

## Connect your own backend

Deploy the [room service on Oblien](docs/oblien.md) or [start it in your own process](docs/self-hosted.md). For a separate service generate one random secret once with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Save it in your backend and room service secret stores as `ONVO_API_KEY`. Never send it to a browser. Use distinct keys and isolated instances for different websites and environments.

```js
import { createMultiplayer } from 'onvo-multiplayer/server'

const rooms = createMultiplayer({
  endpoint: process.env.ROOMS_INTERNAL_URL, // e.g. https://private-rooms.example.com/v3
  apiKey: process.env.ONVO_API_KEY,
})

// An Express example. Your authentication and CSRF middleware run first.
app.post('/api/game/session', requireUser, verifyCsrf, async (req, res) => {
  const grant = await rooms.issueGrant({
    gameId: 'rally',
    userId: String(req.user.id),
    displayName: req.user.publicName,
    ttlSeconds: 3600,
  })
  res.set('Cache-Control', 'no-store').json(grant)
})
```

Take the ID and the game entitlement from your authenticated session. Rate-limit this endpoint per user and network. Use a public label of 1–24 characters. Keep one grant in memory for the life of the play session. A grant is limited to one game and server. It expires in one hour by default, with a maximum of two hours. Expiry closes connected seats. Use `await rooms.revokeUser({ gameId: 'rally', userId: String(user.id) })` to invalidate all of that user's grants and seats in this game. Reissue only after your site reauthorizes the user. Protect your own API against forged requests and handle unavailable capacity.

## Connect a browser

```js
import { createClient } from 'onvo-multiplayer'

const response = await fetch('/api/game/session', { method: 'POST' }) // include your site's CSRF header
if (!response.ok) throw Error('Could not start a session')
const { token } = await response.json()
const client = createClient({
  endpoint: 'https://rooms.example.com/v3',
  gameId: 'rally',
  getToken: () => token,
})
const available = await client.rooms.list()
const room = available.length
  ? await client.rooms.join(available[0].id)
  : await client.rooms.create({ name: 'Rally', capacity: 4 })

const off = room.subscribe(() => render(room.getSnapshot()))
render(room.getSnapshot())
const offChat = room.onChat(message => showMessage(message.text))
const offEvent = room.onEvent(event => handleAction(event.name, event.data))
await room.chat('Ready')
if (room.getSnapshot().hostId === room.getSnapshot().selfId) {
  await room.setState({ lap: 1 }, room.getSnapshot().version)
} else {
  await room.send('ready', true, { to: 'host' })
}
// When leaving, call off(), offChat(), offEvent() and await room.leave().
```

Render labels and messages as text. `members[].guestName` carries the site label for compatibility with the current protocol. `ownerId` is scoped to one room. It stays consistent across that user's grants in the room. Keep your database IDs out of game state and public messages.

The host owns shared state. Pass the snapshot version to reject a stale write. Use events for short actions and state for the current snapshot that a late joiner should see. Treat player input as untrusted. Keep competitive scores, purchases, rewards and durable progress on your backend.

## Room lifetime

Each process owns an in-memory directory and writes the state of its rooms. A restart ends those rooms. Route players and reconnects back to the same process. See [running and draining a room server](docs/oblien.md) before scaling out. Your application owns persistent saves and account data.

For games published on ONVO, use the [hosted game SDK](https://onvo.me/docs/sdk). ONVO runs account sign-in and the sandbox there. An ONVO account token never belongs in a white-label game.
