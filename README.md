# ONVO multiplayer

Keep your game's own accounts, screens and rules. Add rooms, live player events, chat and shared state with one npm package. The browser and the server speak the same room protocol as ONVO.

| Where | Module | Responsibility |
| --- | --- | --- |
| Your game | `onvo` | Find, create and join rooms. Receive state, send events and chat. |
| Your API | `onvo/server` | Turn a verified site user into a temporary player grant. Revoke a user on logout or suspension. |
| Your runtime | `onvo-rooms` or `createRoomServer` | Run the room engine on a private VM or in your Node process. |
| Your deployment script | `onvo/oblien` | Prepare a private VM and plan capacity with Oblien SDK 7.0.1. |

Use the [custom domain guide](docs/custom-domains.md) when players should use their ONVO accounts on your site. The rest of this guide assumes your site authenticates its own users.

## Run two players

Use Node.js 24 and npm. From this checkout run the following commands.

```sh
npm ci
npm run demo
```

Open the printed loopback address in two tabs. Start a room in the first tab. Refresh the list and join in the second. Send a message and use the host's **Add point** button. Both tabs see the same score. Each tab gets a synthetic local identity. The demo binds to loopback.

For a separate project, run `npm pack` here and install the resulting tarball with `npm install /path/to/onvo-0.0.1.tgz`. After a registry release the install command is `npm install onvo`.

## Connect your own backend

Deploy the [room service on Oblien](docs/oblien.md) or start it in your own process. For a separate service generate one random secret once with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Save it in your backend and room service secret stores as `ONVO_API_KEY`. Never send it to a browser. Use distinct keys and isolated instances for different websites and environments.

```js
import { createMultiplayer } from 'onvo/server'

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
import { createClient } from 'onvo'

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
room.onChat(message => showMessage(message.text))
room.onEvent(event => handleAction(event.name, event.data))
await room.chat('Ready')
if (room.getSnapshot().hostId === room.getSnapshot().selfId) {
  await room.setState({ lap: 1 }, room.getSnapshot().version)
} else {
  await room.send('ready', true, { to: 'host' })
}
// On teardown unsubscribe with off() and call await room.leave().
```

Render labels and messages as text. `members[].guestName` carries the site label for compatibility with the current protocol. `ownerId` is scoped to one room. It stays consistent across that user's grants in the room. Keep your database IDs out of game state and public messages.

The host owns shared state. Pass the snapshot version to reject a stale write. Use events for short actions and state for the current snapshot that a late joiner should see. Treat player input as untrusted. Keep competitive scores, purchases, rewards and durable progress on your backend.

## What runs where

A site can also call `createRoomServer({ games: ['rally'], origins: ['https://race.example'] })`, await `server.listen(4179)` and call `server.issueGrant()` directly. The management endpoints stay disabled unless you configure an API key. The server uses one in-memory writer per room. It supports discovery, host controls, room codes, spectators, group channels, chat, reactions, movement, reconnect and versioned state. Each instance has its own directory. A restart ends its rooms. The standalone service does not connect to ONVO's account database, voice service, Store, payments, analytics or cloud saves.

For games published on ONVO, use the [hosted game SDK](https://onvo.me/docs/sdk). ONVO runs account sign-in and the sandbox there. An ONVO account token never belongs in a white-label game.
