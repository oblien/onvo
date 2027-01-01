# Self-host ONVO multiplayer

The same ONVO room server that runs on [Oblien](oblien.md) runs in your Node.js backend or a separate container. Your application handles sign-in. No Oblien credentials are required.

## Inside an existing Node.js application

Install the SDK from the [quickstart](quickstart.md). In your trusted server process, start one room server and keep it alive across requests.

```js
import { createRoomServer } from 'onvo-multiplayer/server'

const rooms = createRoomServer({
  games: ['rally'],
  origins: ['https://race.example.com'],
})
await rooms.listen(4179) // 127.0.0.1 by default

// Your own authentication, CSRF, entitlement and rate checks run first.
app.post('/api/game/session', requirePlayer, async (req, res) => {
  const grant = rooms.issueGrant({
    gameId: 'rally',
    userId: String(req.user.id),
    displayName: req.user.publicName,
  })
  res.set('Cache-Control', 'no-store').json(grant)
})
```

With in-process issuance the private management routes stay disabled. On logout call `rooms.revokeUser({ gameId: 'rally', userId: String(user.id) })`. For an optional voice server, pass `voice: await liveKit(config)` to `createRoomServer`. See the [media setup](voice.md).

## Separate Node.js service

Generate a dedicated 32-byte random base64url key and store it privately. Use the same key in your site's backend and the room service. The CLI accepts `ONVO_API_KEY` from a secret manager or `ONVO_API_KEY_FILE` pointing at a mounted secret. A file setting takes precedence.

```sh
ONVO_GAMES=rally ONVO_ORIGINS=https://race.example.com \
  ONVO_API_KEY_FILE=/run/secrets/room-key npx onvo serve
```

The listener defaults to `127.0.0.1:4179`. Configure `HOST` and `PORT` to change it. Use comma-separated game IDs and exact HTTPS origins. Use `createMultiplayer` on your site backend as shown in the [quickstart](quickstart.md). It uses the service key to talk to the private `/v3/site/` API.

## Docker

From a project with the SDK installed, package the installed version in a fresh build directory. This keeps your game files and credentials out of the Docker build context. The included Dockerfile installs the server and its optional LiveKit dependency.

```sh
mkdir room-image
npm pack --ignore-scripts ./node_modules/onvo-multiplayer --pack-destination room-image
cp node_modules/onvo-multiplayer/examples/Dockerfile room-image/
docker build -t rally-rooms room-image
```

Mount the service key as a read-only file and publish the service on loopback behind your gateway.

```sh
docker run --rm -p 127.0.0.1:4179:4179 \
  -e ONVO_GAMES=rally -e ONVO_ORIGINS=https://race.example.com \
  --mount type=bind,src=/run/secrets/room-key,dst=/run/oblien-secrets/ONVO_API_KEY,readonly \
  rally-rooms
```

## Before accepting players

- Check `GET /healthz` privately. Route only `/v3/play/` to browsers through HTTPS, including WebSocket upgrades for `/v3/play/socket`. Preserve the Origin header. Keep `/v3/site/` private and use HTTPS for remote backend calls.
- Use one writer per game group. Rooms and grants live in memory. Configure a persistent store in your own game backend for player saves. Independent replicas have separate room directories.
- Exercise two real app sessions and verify reconnect, chat and logout. The CLI check runs on a separate temporary instance.
- To retire a service, put it in drain mode and keep its existing routes available until rooms, pending tickets and sockets reach zero. The CLI enters drain mode on SIGTERM or SIGINT. Set the orchestrator's shutdown grace period accordingly. See [capacity and draining](oblien.md#scaling-and-safe-removal).
