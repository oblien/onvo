---
name: onvo-multiplayer
description: Add or debug real-time ONVO multiplayer for games using a site's own players, including rooms, shared state, text chat, optional LiveKit voice, and deployment on Oblien or a self-hosted server. Use when integrating the onvo-multiplayer npm SDK or testing a game's multiplayer flow.
---

# ONVO multiplayer

## Choose the integration

- For the site's own players, use `onvo-multiplayer` in the game and `onvo-multiplayer/server` on its backend. Keep the existing login, game loop and UI. Look for an existing room server or gateway before creating another.
- A game running inside the ONVO player already receives `game` in `mount(root, game)`. Use that bridge. For an existing ONVO game on a different domain, see `docs/custom-domains.md` in the SDK. Neither flow needs a second room server.

## Get a working baseline

Read `llms.txt` and `docs/quickstart.md` in the SDK checkout or installed `node_modules/onvo-multiplayer`. Use the project's installed version. From the SDK checkout, run `npm ci` and `npm run build`, then use `node server/cli.mjs` in place of `npx onvo`.

- `npx onvo check --json` exercises two players on loopback and exits. A failure reports the failing step. This only tests the installation.
- `npx onvo demo` starts the local two-tab example. `npx onvo init multiplayer-demo` copies its source into a new directory. Its generated users are for local testing.
- Use the installed package's `dist/index.d.ts`, `dist/server.d.ts` and `dist/voice.d.ts` to check signatures and return values.

## Wire the game

1. Issue one short-lived grant per authorized play session. Use `createMultiplayer` for a separate room service or `createRoomServer` for an embedded server. Derive the game and player ID from the site's verified session and permissions. Return only the grant with `Cache-Control: no-store`. Revoke the player's seats for that game on logout. Keep service keys, deployment tokens and LiveKit secrets server-side.
2. Call `createClient({ endpoint, gameId, getToken })` with the public HTTPS address ending in `/v3`. Keep the token in memory. Join the room selected by the player or create one. Don't silently create another room after a failed join.
3. Render `room.getSnapshot()` once, then `room.subscribe` for updates. Send player actions to the host with `room.send(name, data, { to: 'host' })`. Validate actions. The host writes `room.setState(next, version)` using the current snapshot version. Late joiners get the state. Keep competitive results and durable progress on the trusted backend.
4. Send text with `room.chat`, listen with `room.onChat` and render messages as text. For voice, follow `docs/voice.md`. Connect once per room and call `toggleMic()` only from an explicit player action. Keep text and gameplay available if media fails.
5. On exit, remove listeners and destroy voice. `room.leave()` leaves one seat. `room.end()` ends the room for everyone.

## Verify the actual integration

Use two distinct sessions. Create and join, send a chat, check host-only writes, sync a state change, rejoin and verify the current state. Confirm logout revokes access. For voice, check no automatic capture, remote audio after opt-in and device release on leave. Report any untested steps separately.

For deployment start with `docs/oblien.md`. Prepare the VM request locally and keep the allocation ID stable across retries. Provision paid resources only when authorized. For another host use `docs/self-hosted.md`. Both use a single in-memory directory per instance. Keep each room on its original writer.
