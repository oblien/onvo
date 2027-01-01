# ONVO Multiplayer SDK

Use the room engine behind ONVO Online. Players can host, join, spectate, chat and pick up the current game state when they reconnect. Choose who manages sign-in and rooms.

| Where you build | Start here |
| --- | --- |
| Your site, with your own players | [Run rooms on Oblien](docs/oblien.md) with `onvo-multiplayer/oblien`. Connect your backend with `onvo-multiplayer/server` and keep your own sign-in and UI. |
| A game hosted by ONVO | [Use the ONVO API](docs/onvo-api.md) with `onvo-multiplayer/api`. ONVO handles accounts, the player and rooms. You can use a [custom domain](docs/custom-domains.md). |

You can also [self-host the same room server](docs/self-hosted.md) in Node.js or Docker. Both private hosting options support [voice through LiveKit](docs/voice.md). Text chat and game state work without a media server.

## Try it with two players

Use Node.js 24 and npm. To try the [npm package](https://www.npmjs.com/package/onvo-multiplayer) in an empty directory, run `npx onvo-multiplayer demo`. To add it to your project, install it once and use the local `npx onvo` command.

```sh
npm install onvo-multiplayer
npx onvo demo
```

Open the printed URL in two tabs. Start a room in the first. Refresh and join in the second. Send a message, then click **Add point** as the host. Both players see the score change. The demo creates two local identities and needs no credentials.

For an editable copy, stop the demo, then run these commands from your project.

```sh
npx onvo init my-room
node my-room/site.mjs
```

Open `my-room/site.mjs` for the backend and `my-room/site.html` for the lobby and score controls. The demo only runs on loopback. Replace its synthetic identity with your own authenticated session before serving players.

## Build with a coding agent

Give your agent this prompt in a project with the SDK installed.

> Run `npx onvo guide`. Add a two-player room to this game using our current sign-in and UI. Sync the score, add text chat and enable opt-in voice if LiveKit is configured. Test it with two players. Prepare an Oblien deployment plan and leave provisioning for me.

| Command | Result |
| --- | --- |
| `npx onvo guide` | Print the bundled multiplayer skill with setup and verification steps. |
| `npx onvo check --json` | Test the installed SDK with two local clients. Get a nonzero exit code and the failing step if anything breaks. |
| `npx onvo demo` | Run the demo directly from the installed SDK. |
| `npx onvo init my-room` | Copy the editable demo to a new folder. Run `node my-room/site.mjs` to start it. |

Agents can also read `node_modules/onvo-multiplayer/llms.txt`. The check uses a temporary server on loopback. Verify your actual game and voice separately.

## Choose a module

| Module | What it does |
| --- | --- |
| `onvo-multiplayer` | Find, create and join rooms. Send events and chat. Subscribe to game state. |
| `onvo-multiplayer/voice` | Listen, control the mic, select an input and mute a player locally. |
| `onvo-multiplayer/server` | Grant access to your players, revoke a session or run a room server. |
| `onvo-multiplayer/oblien` | Prepare a private VM and plan capacity with the Oblien SDK. |
| `onvo-multiplayer/api` | Read the game catalog, discover listing options and manage hosted games and personal links. |

## Connect your own backend

The browser asks your backend for a temporary play grant. Your backend checks the session and game access. The browser then presents the grant to the room service to get a seat.

For an [embedded server](docs/self-hosted.md#inside-an-existing-nodejs-application), call `issueGrant` in the same process. No service key is needed. For a **separate service**, generate one 32-byte random key in a private environment.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Store this as `ONVO_API_KEY` in your backend and room service secret stores. Keep it out of the browser. Use a distinct key and isolated server for each site and environment. Set `ROOMS_INTERNAL_URL` to your private HTTPS address ending in `/v3`.

```js
import { createMultiplayer } from 'onvo-multiplayer/server'

const rooms = createMultiplayer({
  endpoint: process.env.ROOMS_INTERNAL_URL, // e.g. https://private-rooms.example.com/v3
  apiKey: process.env.ONVO_API_KEY,
})

// An Express example. Your authentication and CSRF middleware run first.
app.post('/api/game/session', requireUser, verifyCsrf, canPlayRally, async (req, res) => {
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

Use your public HTTPS gateway. Supply your app's CSRF header and pass a room ID when a player picks **Join**. Call `enter()` with no ID only when the player chooses **Create**.

```js
import { createClient } from 'onvo-multiplayer'

const response = await fetch('/api/game/session', {
  method: 'POST',
  headers: { 'X-CSRF-Token': csrfToken }, // from your site's session
})
if (!response.ok) throw Error('Could not start a session')
const { token } = await response.json()
const client = createClient({
  endpoint: 'https://rooms.example.com/v3',
  gameId: 'rally',
  getToken: () => token,
})
const available = await client.rooms.list() // render the list in your lobby
async function enter(roomId) {
  return roomId === undefined
    ? client.rooms.create({ name: 'Rally', capacity: 4 })
    : client.rooms.join(roomId)
}
```

Use the returned room to [manage players, add chat and sync the score](docs/rooms.md). If a room fills up, refresh the list and let the player choose again. A failed join should never create another room.

## Room lifetime

Each process owns an in-memory directory and writes the state of its rooms. A restart ends those rooms. Route players and reconnects back to the same process. Check [room metrics and player analytics](docs/metrics.md) and [drain the server](docs/oblien.md#scaling-and-safe-removal) before replacing it. Your application owns persistent saves and account data.

For games published on ONVO, use the [hosted game SDK](https://onvo.me/docs/sdk). ONVO runs account sign-in and the sandbox there. An ONVO account token never belongs in a white-label game.

## License

The ONVO Multiplayer SDK is licensed under Apache-2.0. The package includes `LICENSE` and third-party notices in `dist/`.
