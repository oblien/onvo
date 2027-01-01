# onvo

One JavaScript package for ONVO games. Use `createPlatform` for registration, releases, images, discovery, libraries and room management. Use `createClient` for direct multiplayer sessions or `onvo/react` to subscribe to room state. ONVO injects its player into hosted games. Only gameplay code runs in the isolated frame.

Read the [SDK guide](https://onvo.me/docs/sdk), [hosted game interface](https://onvo.me/docs/gameplay) and [MCP guide](https://onvo.me/docs/mcp). The [starter archive](https://onvo.me/docs/skills/starter.zip) contains the SDK and a working TypeScript game. In a local checkout use the same paths on your web server.

The ONVO parent handles sign-in, room tickets, sockets and microphone permission. A hosted game uses the `game` parameter in `mount(root, game)` or the `window.onvo` bridge. Keep account tokens, agent credentials and deployment keys out of browser bundles.

## Install

After the first registry release, use `npm i onvo`. For the current local SDK, run `npm pack` in the `packages/onvo` workspace and install the generated tarball with `npm install /path/to/onvo-0.0.1.tgz`. Use Node 22.4+ or 24 for the examples.

```js
import { createPlatform } from 'onvo'
import { readFile } from 'node:fs/promises'

const api = createPlatform({
  endpoint: 'http://127.0.0.1:39806/v3',
  getAccessToken: () => process.env.ONVO_ACCESS_TOKEN
})
const game = 'my-island'
await api.register({
  game, title: 'My Island', category: 'sandbox', online: true,
  player: { layout: 'immersive', orientation: 'any', room_start: 'fresh' }
})
const build = await api.stage(game, await readFile('dist/game.js', 'utf8'))
console.log('Preview', '/games/' + game + '/preview/' + build.version)
```

Offer a concrete multiplayer mechanic before staging unless the mode is already chosen. Test shared play from two independent sessions. Keep explicitly solo games solo. ONVO handles room controls. Your game synchronizes the actual gameplay.

Every signed-in creator can stage **512 MiB across 2,048 extracted files**. For a ZIP, run `const files = await readGameZip(new Blob([await readFile('export.zip')]))` using `onvo/upload`. Test with `previewFiles(manifest, files)` from `onvo/preview`. Open the returned loopback URL and call `close()` on that handle when finished. Use `api.stageFiles(game, files)` or delegated `stageWithAgent(game, files, { token })` in a trusted process. The SDK encrypts locally and sends chunks directly to Oblien. ONVO receives the reservation and receipt.

- **Private preview** opens the selected version in solo mode for the owner.
- **Play by link** uses `api.goLive(game, build.version)` when sharing is authorized. Return `https://onvo.me/games/share/<returned id>`. No Store review is needed. A signed-in player can create an online room. Guests can join when allowed. In a solo game each visitor plays separately.
- **Store** requires approval for each version, including updates and rollbacks. Call `api.review(game, version)` once to submit. New listings and gallery changes need staff review. Updates with the same artwork in the same order as the approved live listing may receive immediate approval. If the decision is `pending`, stop and check `api.reviewStatus(game, version)` later. For `changes_requested`, read the issues and reviewer note, then submit a corrected version. Only after approval and the creator’s go-ahead, call `api.impact` and `api.publish` for that exact version. The current Store version and play link stay available throughout review. See the [creator guide](https://onvo.me/docs/creator.md).

### Hosted play and updates

Share `/games/<game>/play` or the player’s `/games/<game>/rooms/<roomId>` invitation. The `page_url` on a public listing is a static delivery address. ONVO handles accounts, credentials, membership, chat, voice and controls in the parent window. Games can read `game.player`, `game.players`, subscribe with `game.onPlayersChanged(fn)` and request `game.ui.openProfile(seatId)` on a real player click. Treat seat IDs and display labels as opaque. Every signed-in player can hide their profile, even in a room that disallows guests. An anonymous host keeps host rights. Guests and anonymous seats have no profile action.

Read `game.snapshot.connection` at mount and subscribe with `const off = game.onConnectionChanged(snapshot => ...)`. The states are `solo`, `joining`, `connected` and `reconnecting`. Call `off()` on teardown. Multiplayer is ready when `connection === 'connected'`. The legacy `connected` flag is also true in solo. The same subscription reports `hostReturnAt`, the UTC deadline in milliseconds while the host is away. Pause host-dependent actions then. ONVO handles the countdown and return controls. Check `leaveReason` after a server close.

For a coordinated update, inspect `await api.impact(game)` first. The room counts include private rooms and omit solo players. Unknown counts are `null`. With explicit approval, pass `{ expectedLive: confirmedVersion, onUpdate: 'reload' }` to `publish`. All reachable players get a 15-second warning before opening the current release. Previous room state stays with the old version. Use the default notification if players should finish their sessions. Recheck after a conflict.

## Write a hosted game

Export a named `mount` function. Use the type-only import from `onvo/game` for editor completion. Bundle your entry with `esbuild main.ts --bundle --format=iife --global-name=OnvoGame --outfile=dist/game.js`. For offline previews in a Node build script, import `preview` from `onvo/preview` and pass game metadata, the bundle string and a cover data URL. Write the returned HTML to disk.

```ts
import type { MountGame } from 'onvo/game'

export const mount: MountGame<{ taps: number }, 'tap'> = (root, game) => {
  const button = root.appendChild(document.createElement('button'))
  const render = () => {
    button.textContent = 'Taps ' + (game.snapshot.data?.taps ?? 0)
    button.disabled = !game.snapshot.connected
  }
  const tap = async () => {
    const { self, host, data } = game.snapshot
    if (self === host) await game.save({ taps: (data?.taps ?? 0) + 1 })
    else await game.emit('tap', host)
  }
  button.onclick = () => void tap().catch(render)
  render()
  return {
    change: render,
    event(from, data) {
      const { self, host, players } = game.snapshot
      if (self === host && players.includes(from) && data === 'tap') void tap().catch(render)
    }
  }
}
```

This small example drops a conflicting tap on a stale version. For simultaneous edits use a serial action queue on the host as in Mosslight. Validate all payloads and protect irreversible results with trusted server logic.

- In an online game, call `game.openRoom?.()` from a button click to open ONVO’s room panel. Players choose whether to create a room, join a public room or share an invite. Older players still have the Invite button in the toolbar.
- `game.sync('move', pose)` queues paced float32 motion. Return a `sync(from, name, pose)` handler. Use stable object keys and omit unnecessary state. Pass `'@group'` as the third argument for group-only delivery.
- `game.signal(pose)` queues full-precision replaceable movement. Receive it in `signal(from, pose)`. Use a modest update rate and interpolate locally.
- `game.emit(action, recipient?)` requests an acknowledged gameplay event. Receive it in `event(from, action)`. A relay acknowledgement only confirms delivery to the relay.
- `game.save(state)` commits the current host’s checkpoint, or the user's local solo save. `change(previous)` observes changes to `game.snapshot`. Handle session changes when entering and leaving a room.
- Use `focus(active)`, `sound(enabled)` and `look(xSign, ySign)` for the player's controls. The iframe has no microphone permission, voice credentials, chat channel or direct room methods. ONVO handles those in the top-level page.

## Optional milestones

Hosted web games can call `game.milestone?.('level.complete', 3)` when the player completes level three.
Use `level.start`, `level.complete`, `level.fail`, `objective.complete` or `tutorial.complete` with a fixed
integer from 1 to 1024. Keep each number's meaning stable across releases. Never encode a player ID,
input or other personal data. Each play allows up to 32 distinct pairs, counted once each.

The method is available only on hosts that enable it. It returns immediately without confirming delivery.
Always keep progression, saves, achievements and rewards independent of analytics.

## Persistent documents

Hosted games receive `game.storage` and `game.shared` at mount. Signed-in players get account saves across devices. Guests, offline games and private previews use separate IndexedDB buckets. Read `game.storage.mode` to show the player where data goes. The existing `game.save` still checkpoints the room or local solo game. Keep movement and live snapshots off the document API.

```js
const slot = await game.storage.get('world.1')
const saved = await game.storage.set('world.1', { schema: 1, blocks }, slot?.revision ?? null)
const slots = await game.storage.list()
const goal = (await game.shared.get('goal'))?.value ?? 12
```

Supply null to create a missing key and its current revision to replace or delete it. Use `game.storage.delete(key, revision)` for a deliberate deletion. On `conflict`, re-read and merge or present a choice. Each game and owner can store up to 64 keys, 128 KiB per JSON document and 256 KiB combined. Send plain JSON. Cloud storage compresses it internally and counts compact UTF-8 bytes before compression. Never put secrets in game data.

A trusted account play client can use `createClient(...).storage`. Creators manage public game configuration through `createPlatform(...).data(gameId)`, and readers use `.shared(gameId)`. Creator writes are visible immediately when a game is live. See the [storage examples](https://onvo.me/docs/references/storage.mdx) and [agent skill](https://onvo.me/docs/SKILL.md).

## Room documents and ownership

Define `player.room_data` on your game draft. A published build initializes every new room with those rules. For example, declare `[{ name: 'plots', write: 'owner' }, { name: 'mural', write: 'all' }]`. Studio, the creator SDK and MCP accept the same settings. Unconfigured collections are closed.

| Write rule | Who can write |
| --- | --- |
| `owner` | Any player can claim a free key. Only the claimant can update or delete it. |
| `player` | Each player can write one key equal to their room owner ID. |
| `all` | All players can update any key. The first owner's ID stays on the document. |
| `host` | The current host, including after host transfer. |
| `group` | Players in the same group. Reads, writes and notifications are partitioned by current group. |

The first four rules allow room-wide reads. For `group`, acquire a fresh handle when `audience.scope` or the hosted `groupScope` changes. Spectators cannot write. A room collection supports 64 keys, 128 KiB per document and 1 MiB total, separately per group when scoped. It uses the private save revision protocol. The server supplies `owner` outside the JSON. Never use an owner field inside the value to authorize an edit.

```ts
// In a hosted game after joining
const s = game.snapshot
const me = s.owners[s.self]
const plots = game.roomData('plots')
const claimed = await plots.set('north', { color: 'lemon' }, null)
const mine = (await plots.list()).filter(doc => doc.owner === me)
await plots.delete('north', claimed.revision)
```

Check `snapshot.roomId` and `snapshot.collections`. Acquire a new collection on session change. Implement `roomDataChanged({ collection, key, revision })` to refresh on edits. A null revision signals deletion. Refresh after joining or reconnecting because notifications can be missed. Use the full ONVO API with an active game release for room documents. Solo and offline previews cannot access them.

In direct clients use `room.roomData(name)`, `room.onRoomDataChange(listener)` and the roster member's `ownerId`. Each room has a distinct owner namespace. Leaving and returning to the same live room with the same account or guest credential restores ownership. An ended room cannot be reopened through storage. Use private saves for persistent worlds across different rooms.

## Shared player

A hosted game only supplies its bundle and manifest. ONVO draws the title, cover, room controls, invitations, moderation, chat, voice, device selection, settings and fullscreen. The game supplies its own controls, physics and drawing.

The player looks and behaves like the one in the iPhone app. Its measures come from `apps/ios/Sources/Play/Player` and `OnvoColor.swift`, so change them there first. Two capsules float over the game: the game with its controls on one side, people, chat, microphone and invite on the other. After four seconds without a touch they step back. Every game and every room starts with them open, whatever its layout. The arrow folds them into one round button that can be thrown into any corner and stays there. `insets` stay the same in every state.

Room, Chat and Settings share a fixed header. From 700 CSS pixels the panel stands beside the game. On a phone it is a sheet with three heights. Its header moves it, a pull to the bottom closes it, and writing raises it. The open panel is glass with the game behind it. The game has lost its focus by then, and nothing blurs or samples its frames while somebody plays. The second game image, or the cover, is drawn once at 8 × 6 pixels to tint the header. Short screens use a compact header across all tabs. Reduced transparency and higher contrast preferences turn the glass and the tint off, and reduced motion stops every movement.

The loading screen is in `player/launch`. `scenes.js` holds the ten screens, each with a style of its own in `styles`. `launchScreen()` puts only the chosen one into the first HTML response, so it is there before the SDK. `stage.js` drives it afterwards: `--load` goes from 0 to 1, and only opacity, translate, scale and clip-path follow. Pictures beside the cover are requested after 350 ms, with low priority, and never with data saver or below 4G. `open()` lets the running game grow out of the opening and then empties the screen. A creator's own page comes from the CDN like a game and runs in a sandboxed frame (`page.js`). `launchPreview()` from `onvo/launch` shows the same screens in the publish step. The native apps draw their own and use none of this. `test/launch.mjs` checks all of it.

The entry panel shows public activity, each room's admission rules and the invite summary. The private roster and approval queue stay in the trusted player. Incoming chat can float over the game without taking focus or intercepting taps. **Settings → Chat over the game** controls previews on this device. The unread indicator and conversation still work with previews off.

| Layout | Use |
| --- | --- |
| `immersive` (default) | Full window with floating controls. Suitable for a 3D world or canvas. |
| `standard` | Full width and height with the same floating controls. |
| `portrait` | Centered play area with a width limit on wide screens. |
| `minimal` | Like `immersive` on the web, where the controls always start open. The native apps start with them folded. |

Set `player.orientation` to `any`, `portrait` or `landscape` for a hint on touch devices. The player leaves rotation to the user. New games start rooms with a clean state by default. Choose `room_start: 'solo'` only for games that can safely share a local save. Joining a room always uses its current state. Leaving restores the local save.

In every web layout, ONVO controls float over the game. Draw the background across the entire frame. Return a `viewport(view)` handler from `mount` and use `view.insets.top` directly for the top of your HUD. It already accounts for the device and the controls. The handler also receives CSS pixel dimensions, the layout and the fullscreen and collapsed flags. A game with no camera can omit `look`. The player hides camera preferences automatically.

For optional **Settings → Graphics** controls, return `graphicsOptions` and `graphics(settings)` from `mount`. ONVO supplies only the keys the game requested and remembers them per game in the browser. The available keys are `resolution` (auto, low, balanced, high), `reflections` (auto, on, off), `rain` (boolean, initially on) and `fps` (boolean, initially off). The renderer implements the effect. Device preferences stay local.

```js
// Include these fields in the object returned from mount.
const effects = {
  graphicsOptions: ['reflections'],
  graphics({ reflections = 'auto' }) {
    renderer.setReflections(reflections)
  }
}
```

### Run your own player page

Use a dedicated browser document with a viewport meta tag. A trusted host can mount the same player using the ESM entry point. The game string executes only in the isolated frame. Use a same-origin proxy for the API, WebSocket and voice signaling, and provide `/logo.svg` or a custom logo. Install `livekit-client` for the optional loader below. The default loader imports `/onvo-voice.js` from the host when room voice is enabled.

```js
import { createPlayer } from 'onvo/player'

const player = createPlayer({
  game: release, // Published manifest from api.get(gameId)
  bundle: source, // Self-contained JavaScript exposing OnvoGame.mount
  locale: 'ar', // 'en' by default
  endpoint: location.origin + '/v3',
  loadVoice: () => import('livekit-client')
})
// When leaving the page or unmounting a component
player.destroy()
```

On ONVO, sign in to host a room. Guests can browse and join existing rooms when guest play is enabled. The standalone lab also allows guest hosts for local testing. Omit `getToken` for guests. For signed-in players supply an async function returning a game-scoped play grant. Never put account keys or bearer tokens in a game bundle. `createPlayer` owns one frame per document and survives resizes and menu changes. Call `destroy()` to release the microphone, socket, frame and listeners. Use `onvo/preview` in Node for the offline HTML export.

## Direct multiplayer clients

In Node, the installed client can host a game as an ordinary player. In a browser, use the same import from a bundler or import `createClient` directly from `/onvo.js` on the lab origin. The local server allows same-origin browser clients and non-browser callers without an Origin header. For a separate frontend dev server, serve the demo on the lab origin or configure a same-origin HTTP and WebSocket reverse proxy with an explicitly trusted development origin.

```js
import { createClient } from 'onvo'

const config = { endpoint: 'http://127.0.0.1:4179/v3', gameId: 'example-island' }
const a = createClient(config)
const b = createClient(config)
const host = await a.rooms.create({ name: 'Island', capacity: 2, code: 'NORTH' })
const player = await b.rooms.join(host.id, { code: 'NORTH' })
const unsubscribe = host.onEvent(({ from, name, data }) => {
  console.log(from, name, data)
})
await player.send('build', { tile: [3, 5] }, { to: 'host' })
await host.setRole(player.getSnapshot().selfId, 'builder')
await host.setState({ blocks: [[3, 5]] })
await player.chat('Meet by the bridge!')
unsubscribe()
await host.end()
```

Each client lazily requests one anonymous, game-scoped grant and keeps it in memory. An optional `getToken` callback returns a previously issued **play grant** for that game. The lab rejects unrelated tokens. A new grant creates a new guest seat. Same-origin browsers keep a separate HttpOnly guest credential across refreshes. Node clients must retain the grant or use a separate cookie jar for each guest to preserve ownership. Clearing that credential starts a new identity.

### Groups and communication

The shared player owns chat, microphones, invitations, access and moderation. A trusted browser or Node integration can also use the room API. Choose one group per seat. Each channel has its own LiveKit session. To opt into private messages, set `direct: true` and enable room chat.

```ts
await host.setChannels({
  groups: [{id: 'coral', label: 'Coral'}, {id: 'tide', label: 'Tide'}],
  chat: 'both', voice: 'group', direct: false
})
await host.assignGroup(host.getSnapshot().selfId, 'coral')
await host.assignGroup(player.getSnapshot().selfId, 'coral')
await host.setModerator(player.getSnapshot().selfId, true, ['admit', 'mute'])
await host.chat('Meet by the pump', {channel: 'group'})
await host.send('mark', [84, 144], {to: '@group'})
```

In a hosted game use `game.signal(data, '@group')`, `game.emit(data, '@group')`, `game.roomData(name)`, and `game.openChat?.()` on a user gesture. For secret game logic, the `RoomRules` type exported by `onvo/game` describes an optional operator-installed module. See [Groups and trusted rules](https://onvo.me/docs/references/channels.mdx).

### React

Create or join the room from an explicit user action. The component subscribes to an existing connection. Keep that connection in the session owner and explicitly leave when the user exits the match.

```tsx
import type { Room } from 'onvo'
import { useRoom } from 'onvo/react'

export function Roster({ room }: { room: Room | null }) {
  const view = useRoom(room)
  if (!view) return <p>Choose a room</p>
  return <ul>{view.members.map(member =>
    <li key={member.id}>
      {member.id === view.selfId ? 'You' : member.id}
      {member.id === view.hostId && ' · Host'}
      {!member.connected && ' · Reconnecting'}
    </li>
  )}</ul>
}
```

### Player details

The room roster exposes an optional `member.gender` of `'male'` or `'female'` for public seats whose accounts share it. Hosted games can read `game.player.gender`, each entry in `game.players` or `game.snapshot.genders?.[seatId]`. The field is absent for guests, solo play, hidden seats, private profiles and undisclosed values. Use a neutral fallback and update it on `game.onPlayersChanged`. The SDK never receives dates of birth.

### Countries

```ts
import { countryFlag, countryName } from 'onvo/countries';

const room = await client.rooms.create({ allowedCountries: ['FI', 'DE'] });
const snapshot = room.getSnapshot();
for (const seat of snapshot.members) {
  console.log(seat.id, countryFlag(seat.country), countryName(seat.country, 'en'));
}
await room.setAllowedCountries([]); // The host can allow every country again.
```

Listings and invite summaries expose `creatorCountry` and `allowedCountries`. The current host controls new admissions. A nonempty list excludes unknown countries, including spectators, and an ineligible join returns `country_restricted`. Changing the list invalidates excluded requests and unused tickets. The server uses the account country even when hidden. Existing seats stay admitted through privacy changes, reconnects and recovery.

Members and join requests display the publicly shared account country, including on anonymous seats. Signed-out guests use the edge estimate. Unknown or hidden countries are `null`. The room list and invitation omit a hidden creator's country. Hosted games receive `view.countries[seatId]`, `view.creatorCountry` and `view.allowedCountries`. The shared player provides flags and controls. Keep identity, moderation, ownership and legal eligibility independent of flags.

### Room contract

| API | Semantics |
| --- | --- |
| `client.rooms.list()` | Visible rooms in this game. Hidden rooms can still be joined by ID under their admission policy. |
| `client.rooms.create(options)` | Name, capacity from 1 to 16 including spectators, optional 4–32 character code, `listed`, `requiresApproval`, chat and voice flags. Code rooms default to unlisted. |
| `client.rooms.info(id)` | Preview a room without taking a seat. Optional `host` describes its current host. Only the reserving session can receive `claimOwner: true` while its seat is held. |
| `client.rooms.join(id, { code, spectator }, { signal, onWaiting })` | Resolve after admission and the first snapshot. Both option objects are optional. Pass an AbortSignal to withdraw. The waiting callback receives the expiry time in Unix milliseconds. |
| `room.getSnapshot()` and `room.subscribe(fn)` | A cached snapshot with identity, host, members, connection status, public state and version. Treat it as immutable. The subscription returns an unsubscribe function. |
| `room.send(name, data, { to })` and `room.onEvent(fn)` | Send JSON to one member ID or the current `'host'`. Omit the third argument to broadcast to the room including the sender and spectators. Spectators cannot send game events. Sender identity is supplied by the relay. |
| `room.sync(name, data, to?)` and `room.onSignal(fn)` | Paced float32 movement. Use ordinary numbers, flags and short, stable field names. The optional target is `'@group'`. |
| `room.signal(name, data)` and `room.onSignal(fn)` | Best-effort movement. Returns false when unavailable or under pressure. No acknowledgement, replay or self-echo. Senders must be players. |
| `room.chat(text)` and `room.onChat(fn)` | Text messages limited to 500 characters, one per 500 ms per seat. Spectators may chat when enabled. Render all input as text. No history. |
| `room.ready(boolean)` | Update the caller's player readiness. |
| `room.setState(json, expectedVersion)` | Host-only replacement of public state up to 8 KiB. Defaults to the local snapshot version. Handle `stale_version` by reading the latest state and reconsidering the action. |
| `room.setRole(id, label)` | The owner assigns a game label or clears it with null. A label never grants privileges. |
| `room.setModerator(id, boolean)` | Owner grants or revokes moderator rights for a connected player. |
| `room.setListed(boolean)` | Owner changes public discovery without changing the existing code, lock or approval requirement. |
| `room.setApprovalRequired(boolean)` | Owner enables or disables approval for new entrants. Existing players keep their seats. |
| `room.decideRequest(requestId, approve)` | Owner or moderator accepts or declines an ID from `room.getSnapshot().requests`. Each ID can be decided once. |
| `room.setLocked(boolean)` | Owner or moderator closes new admissions. Existing seats can reconnect while locked. |
| `room.mute(id, boolean)`, `room.kick(id)`, `room.ban(id)` | Owner or moderator. Mute blocks chat and voice publishing. Kick denies re-entry for 60 seconds. A room ban lasts until unbanned or the room closes. Moderators cannot target other moderators or the owner. |
| `room.unban(id)` | Owner removes a ban using an ID from the owner-only `snapshot.banned` list. |
| `room.setChatEnabled(boolean)`, `room.setVoiceEnabled(boolean)` | Owner changes room-wide settings. `snapshot.voiceAvailable` indicates a configured voice service. |
| `room.voiceAccess()` | Trusted player only. Requests a short-lived voice grant. Spectators and muted players may listen. |
| `room.transferHost(id)`, `room.end()` | The host can transfer explicitly to a connected signed-in player, including a hidden account. End closes immediately for everyone. |
| `room.leave()` | Leaving as host reserves your seat for up to 60 seconds. The room closes with `host_timeout` if you do not return. Other seats leave immediately. |

A host leaving pauses discovery and new admissions. Reopening the exact room with the same signed-in browser session reclaims the original seat. `rooms.info(id)` exposes `claimOwner` to that session and `hostReturnAt` during the countdown. A fresh request never extends this deadline. Only a successful socket welcome clears it. An explicit transfer preserves the creator’s plan and counts against the original creator’s quota.

A private link hides the room from discovery. Anyone with that link can attempt to join. Set `requiresApproval: true` or a code when access needs further restriction. Locking a room cancels pending requests and blocks newcomers. Turning approval off cancels the queue so that each waiting person can choose to join again. Listing counts distinguish `playing` (connected players) from `occupied` (all held seats, including spectators and reconnect reservations). A waiting applicant contributes to neither count.

Commands resolve on relay acknowledgement. Validate incoming event names, payloads, active turns and conditions in your game. A connection drop rejects in-flight calls. An acknowledgement timeout leaves the outcome uncertain. Avoid blind retries. Use application action IDs for operations with lasting effects.

## Plain WebSocket without the package

Paste this snippet in the console of the running lab page or run it in an ES module on the same origin. Replace the event handler to consume authoritative room frames and game payloads.

```js
const api = '/v3/play/manual'
async function post(path, body, token) {
  const headers = { 'content-type': 'application/json' }
  if (token) headers.authorization = 'Bearer ' + token
  const res = await fetch(api + path, { method: 'POST', headers, body: JSON.stringify(body) })
  const json = await res.json()
  if (!res.ok) throw new Error(json.error.code)
  return json.data
}
const { token } = await post('/guest', {})
const id = new URLSearchParams(location.search).get('join')
const { roomId, ticket, shard } = await post('/rooms/' + id + '/join', {}, token)
const url = new URL('/v3/play/socket', location.href)
url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
const ws = new WebSocket(url, shard ? ['onvo.v1.' + shard] : [])
ws.onopen = () => ws.send(JSON.stringify({ v: 1, type: 'auth', ticket }))
ws.onmessage = ({ data }) => {
  const packet = JSON.parse(data)
  if (packet.type === 'welcome') {
    console.log('Room', roomId)
    ws.send(JSON.stringify({ v: 1, id: '1', type: 'event', name: 'wave', data: { x: 2 } }))
  }
  if (packet.type === 'event') console.log(packet.from, packet.name, packet.data)
}
```

### Wire reference

The HTTP prefix is `/v3/play/{gameId}`. Use JSON objects and the play grant as an HTTP bearer only. Success returns `{data}`. Errors return `{error:{code}}` on game API validation and admission failures.

| Route | Request | Result |
| --- | --- | --- |
| `POST /guest` | Empty object, no credentials | `{token}` valid for one hour |
| `GET /rooms` | No body | Listing array |
| `POST /rooms` | Create options, account play grant on ONVO | `{roomId,ticket,shard?}` |
| `POST /rooms/{id}/info` | Empty object | Room summary without names of members, game state or codes |
| `POST /rooms/{id}/join` | Join options | `{roomId,ticket,shard?}` |
| `GET /rooms/{id}/storage/{collection}` | Current play grant and connected seat | `{items}` with owner metadata |
| `GET /rooms/{id}/storage/{collection}/{key}` | Same membership | `{document}` or `{document:null}` |
| `PUT /rooms/{id}/storage/{collection}/{key}` | `{value,revision}` | Metadata with immutable owner, use null revision to claim |
| `DELETE /rooms/{id}/storage/{collection}/{key}` | `{revision}` | `{ok:true}` |
| `POST /rooms/{id}/resume` | Empty object, same grant | Fresh ticket for a joined seat |

The socket path is `/v3/play/socket`. When admission returns a shard, use the WebSocket subprotocol `onvo.v1.<shard>` for routing. Never put credentials in the URL or subprotocol. The first message must be `{v:1,type:'auth',ticket}` encoded as JSON. It expires after eight seconds and is consumed once. The server waits three seconds for authentication. `welcome` contains `selfId` and `room`. Subsequent `room` frames replace the entire public view.

An approval room first sends `{type:'waiting',roomId,expiresAt,waitMs}`. Keep this socket open without sending commands. Close it to withdraw. The server allows one request per subject in a room and at most 16 pending requests per room. Use the relative duration `waitMs` for the wait timer and the Unix timestamp `expiresAt` in milliseconds for display. Older servers may omit `waitMs`. The current default is 60 seconds. Room and grant expiry can shorten it. Owners and moderators receive the queue in their snapshot and in `{type:'requests',requests}` updates. Approval sends `welcome` over the same socket. The server closes the socket on denial, expiry or cancellation, with a reason such as `declined`, `request_expired`, `full` or `access_changed`.

Commands use `{v:1,id,type,...fields}` with increasing positive decimal strings for IDs on each connection. The server responds with `{type:'ack',id,error?}`. Check `apps/api/src/modules/play/protocol.ts` for the precise TypeBox declarations. Unknown fields and structurally invalid commands terminate the connection. Unauthorized valid commands receive an error acknowledgement.

| Command type | Fields | Who |
| --- | --- | --- |
| `event` | `name, data, to?` | Player |
| `chat` | `text`, optional `channel` (room, group or direct), `scope` for group or `to` for direct | Authorized unmuted player |
| `channels` | `channels` | Owner unless the game manages groups |
| `assign` | `member, group` (null removes membership) | Owner or delegated assign permission |
| `selectVoice` | `channel` (room or group) | Member in choice mode |
| `ready` | `value` | Player |
| `state` | `state, expectedVersion` | Host |
| `role` | `member, role` | Host |
| `listed`, `approval` | `value` | Owner |
| `decide` | `request, value` where true approves and false declines | Owner or moderator |
| `lock` | `value` | Owner or moderator |
| `mute` | `member, value, medium?` (text, voice or omit for both) | Owner or moderator with mute permission |
| `kick`, `ban` | `member` | Owner or moderator |
| `unban`, `transfer` | `member` | Owner |
| `moderator` | `member, value, permissions?` | Owner |
| `chatPolicy`, `voicePolicy` | `value` | Owner |
| `voice` | None | Connected member when voice is enabled. Success adds `access` to the acknowledgement. |
| `end` | None | Host |
| `leave` | None | Any seat |

The relay emits `event` with `from, name, data, private` or `chat` with `id, from, text, channel, to?`. A raw group event targets `@group:` plus the sender’s current `audience.scope`. Include that scope as `scope` on a raw group signal or group chat command. Targeted events are visible to the relay and intended live recipient. They are never put in the public snapshot. The server retains disconnected seats for 15 seconds from detection. The SDK makes bounded retries with fresh tickets. Room state returns on reconnect. Missed events and chat do not replay.

### Compact movement and rate limits

```js
room.onSignal(({ from, name, data }) => {
  if (name === 'move' && data && Number.isFinite(data.x) && Number.isFinite(data.z)) {
    targets.set(from, data)
  }
})
room.sync('move', { x, z, yaw, running })
```

Use `sync` for replaceable float32 movement and `signal` for full-precision data. A true return value means locally queued. Interpolate received targets on render frames. Send a fresh value on join or reconnect. Use acknowledged events or checkpoints for durable changes. The hosted equivalent of `room.sync('sync.move', pose)` is `game.sync('move', pose)`.

The SDK negotiates a binary layout per socket when the ticket advertises `motion: 1`. The encoder sends only changed numeric fields when that saves bytes and packs boolean values into bits. Each connection supports up to four compact streams with fixed object keys, constant short strings, up to 32 numbers and 32 booleans per layout, up to 64 nodes and nesting depth five. When a compact sample includes an integer that would round, the SDK tries a full-precision binary layout. A changed shape, unsupported layout or exhausted stream budget falls back to JSON. Send a complete sample each time. The SDK handles changes and the worker maintains each receiver's baseline separately. Set `motion: 'json'` on `createClient` to force the original wire format.

Manual clients can continue authenticating with the JSON auth message above. Send `{v:1,type:'signal',name,data}` without an ID. A recipient gets `{type:'signal',from,name,data}` or `{type:'signals',items:[...signals]}`. The worker never sends binary to a client that did not opt in. Incoming movement is limited to 2 KiB. Workers keep the latest value per sender for up to four pending streams. A slow socket skips transient traffic above 32 KiB queued. A reliable delivery above 256 KiB queued terminates the slow connection. Incoming frames are limited to 16 KiB and 80 per second per connection.

Use `room.getSnapshot().rates` or `game.snapshot.rates` when available. The worker limits sustained movement per player (`playerHz`) and across the room (`roomHz`) before fan-out. The SDK paces `sync` with the connected player count. Reliable events and state writes use separate `playerEvents` and `roomEvents` budgets and can reject with `rate_limited`. Chat, moderation and LiveKit controls have separate policies. Room rate profiles come from the server at creation and survive ownership changes.

## Voice

The top-level player connects to audio on entry to a voice-enabled room. Everyone starts with their microphone off. Tapping the mic in the top bar or People requests browser permission once the audio connection is ready. Tapping again stops capture. Choose the active device or system default in **People → Microphone**. A pending permission response cannot reactivate a canceled or muted mic. Users can also silence another player for themselves. Moderator mute also blocks sending chat. The worker issues a 45-second admission token bound to the current room channel, seat and microphone permission. A listener cannot publish. No grant allows a camera, screen or data publishing.

The ONVO player uses the LiveKit browser SDK for capture, local level analysis, playback and WebRTC transport. An enabled microphone stays on through silence. The meter only changes the icon. See [room audio](VOICE.md) for TURN, devices and tests. The game socket only delivers control messages. When a seat with voice access disconnects, is replaced, is removed or changes mute policy, the server retires that voice channel. This prevents a still-valid grant from returning to the active channel. Other players keep their microphone settings across a peer change. A player who loses their own game connection or is muted must tap the mic to speak again. Disabling voice, leaving or ending a room stops capture.



| Variable | Value |
| --- | --- |
| `ONVO_LIVEKIT_URL` | Browser-visible WSS endpoint, or WS for loopback only |
| `ONVO_LIVEKIT_API_KEY` | Development API key |
| `ONVO_LIVEKIT_API_SECRET` | Server-only secret of at least 32 characters |
| `ONVO_LIVEKIT_SERVICE_URL` | Optional trusted HTTP(S) management endpoint for room retirement |

Use separate credentials for each environment. Keep them out of game code, browser environment variables and logs. See the [LiveKit port guide](https://docs.livekit.io/transport/self-hosting/ports-firewall/) and [distributed deployment guide](https://docs.livekit.io/transport/self-hosting/distributed/). Check reachable ICE candidates, TURN fallback, UDP buffers and SFU capacity before any public test.

## Room routing and testing

The default is two private Node workers. Set `ONVO_ROOM_WORKERS` to an integer from 1 to 32 to change it. One worker owns all state for a room. A stable four-digit hexadecimal prefix selects that worker for admissions and reconnects. The gateway checks the browser origin, admits guests and passes WebSocket bytes with backpressure. No database or Redis operation runs per movement packet. The integrated API stores guest grants in Redis. The standalone server stores them locally.

To exercise multiple gateways on one computer, start one or more dedicated workers. Supply the same randomly generated secret of at least 32 characters to the gateway and each worker through a private environment.

```sh
# Terminal 1, in packages/onvo
ONVO_SHARD=0001 ONVO_WORKER_PORT=4191 npm run worker

# Terminal 2, in packages/onvo
ONVO_ROOM_POOL='[{"id":"0001","origin":"http://127.0.0.1:4191"}]' npm run lab
```

Set `ONVO_WORKER_SECRET` in both terminals before starting.

Each worker caps rooms at 1,024 and connections at 4,096. A room has at most 16 seats, including spectators. Measure capacity independently of these configured limits. Restarting a worker loses its in-memory rooms. Reconnect recovers a brief network loss while the worker is healthy. It cannot restore a lost process. A production rollout still needs tested recovery, abuse controls, release authorization and regional performance validation.

Anonymous moderation uses an HttpOnly browser cookie. Tabs in the same profile share a moderation identity. Clearing the cookie, using another profile or generating a new anonymous identity can bypass it. Link real authenticated accounts to stable subjects before enforcing durable bans. Game labels do not change platform authority. The player host can cheat in a client-authoritative game. Verify valuable outcomes on a trusted server.

```sh
# Inside packages/onvo
npm test
ONVO_TEST_ROOMS=64 ONVO_TEST_WORKERS=4 ONVO_TEST_PLAYERS=8 ONVO_TEST_SECONDS=15 npm run test:load

# With the standalone voice lab running in another terminal
npm exec -- playwright install chromium
ONVO_DEV_WEB_PORT=4179 npm run test:voice
ONVO_DEV_WEB_PORT=4179 npm run test:voice:start
ONVO_DEV_WEB_PORT=4179 ONVO_GAME_TEST_ID=mosslight npm run test:voice
ONVO_DEV_WEB_PORT=4179 npm run test:voice:rooms
ONVO_DEV_WEB_PORT=4179 npm run test:voice:game
```

The load scenario starts its own loopback server and real SDK sockets. It records the actual send rate, fan-out, skipped updates and acknowledgements. It checks sender isolation and delivery counts across rooms. The browser test uses two independent Chromium profiles with synthetic microphone input. It measures incoming WebRTC packets and audio energy in both directions, checks playback and device shutdown, and exercises the room controls. The separate `test:voice:rooms` exercise uses eight Chromium contexts across two calls. It checks the identities on received audio tracks, speaker removal, locked-room recovery and device shutdown. Test physical phones, NAT traversal and media capacity separately before making public capacity claims.

## Room limits and waiting

The shared player handles room creation, waiting, cancellation, renewal and voice. A hosted game can read `roomExpiresAt` from its snapshot. The value is a Unix timestamp in milliseconds, `null` for no fixed deadline or absent before a room is ready. Save player progress to persistent storage. Expiration, an empty room or an unrecoverable disconnect can end a match.

A direct SDK client can request room benefits and opt into waiting. Connect the cancel button to `controller.abort()`.

```js
const benefits = await client.rooms.benefits()
const controller = new AbortController()
const match = await client.rooms.create(
  { name: 'Evening', capacity: 8 },
  { signal: controller.signal, onQueued: ({ position }) => console.log('Waiting', position) }
)
console.log(benefits.hostedRooms, match.getSnapshot().policy?.expiresAt)
```

**Player names.** Read `game.player.name` and `game.players` in the hosted frame. `displayName` is an alias for the same text. Public players use their ONVO display name. Guests and hidden accounts use only their guest nickname. A player label can update after admission, so render once on mount and subscribe to `game.onPlayersChanged`. Use the seat ID for game logic. Keep profile resolution and the name picker in the trusted host.

**The creator sets the room plan.** ONVO checks the creator at creation or MCP preparation. Every participant inherits that room’s movement rates, event budgets, lifetime and voice access. A guest in a Plus room can speak and listen at the same quality as a Plus member. A Plus player joining a Free room cannot unlock voice or raise its rates. Transfers, reconnects, play-grant renewal and recovery preserve the current room profile. Each identity still has its own simultaneous session limit.

The original creator can apply verified Plus to the room while still connected as host. The ONVO player opens Stripe in a separate tab and waits for server confirmation. A trusted host client can call `await client.rooms.applyPlus(room.id)` after the owner chooses to upgrade. This operation never bills anyone. The worker updates rates, lifetime and voice in place for everyone. Repeating the request preserves later host settings. The mic stays muted until the player turns it on. Game code should react to the updated room snapshot and leave billing to ONVO.

| Room plan | Movement per player / room per second | Events per player / room per second | Voice | Lifetime |
| --- | ---: | ---: | --- | --- |
| Free account | 15 / 120 | 20 / 160 | Off | 2 hours |
| Plus account | 30 / 240 | 40 / 320 | Optional, 64 kbps Opus target per mic | No fixed end |

These are default budgets. Read the actual room rates and use fewer updates when possible. A Plus host can create with `voice: false` and enable voice later. In Free rooms the service ignores creation requests for voice, rejects attempts to enable it with `voice_plus_required`, and issues no media grants. The Free room mic opens the host’s Plus offer without starting LiveKit or requesting microphone access. Team membership, moderation, spectator permissions, the host’s switch and service availability still apply. The mic always starts off.

Direct clients can inspect `client.rooms.benefits()` before creating. In a connected room, use `room.getSnapshot().policy.voiceIncluded` for entitlement, `voiceAvailable` for service availability in this room and `voice` for whether it is enabled. Check `audience.voice` and `audience.canSpeak` for the current seat. A hosted game uses `game.snapshot.rates` and leaves media controls to ONVO.

Each signed-in account plays in one room at a time across devices, including when playing anonymously. After a successful join, the previous game connection closes with `session_moved`. Show the return to solo and let the player choose when to rejoin. Never auto-join the old room. If the player was hosting, the usual 60-second host return countdown applies. Opening an invite, requesting approval or reserving a seat alone leaves the current game connected.

Free accounts can host two rooms and reserve four seats across rooms. Plus accounts can host eight and reserve twelve. The seat budget includes pending admissions and reconnects. A host slot remains charged to the creator until the room ends, including during host absence and after an explicit transfer. Joining, reconnecting and asking an existing host for approval are separate from waiting to create a room.

Without `onQueued`, catch `room_queued` and read `error.queue`. Honor `retryAfterMs`, or use `client.rooms.cancelQueue()` to withdraw. Do not retry a timed-out creation automatically. Resolve `room_limit` and `session_limit` by ending a room or leaving a session. The SDK renews eligible play grants and resumes the same seat when possible. Renewal preserves the original room deadline. For creator tools use `api.roomBenefits(game)` and `api.cancelRoomQueue(game)` on a platform client.

When joining an existing room, `429 connection_capacity` means the service has issued no ticket or seat. The hosted player waits automatically. Direct SDK clients can opt in to a cancellable retry. A wait for connection capacity has no queue position and is separate from host approval.

```js
const controller = new AbortController()
const room = await client.rooms.join(roomId, {}, {
  signal: controller.signal,
  onCapacity: ms => console.log('Retrying join in', ms, 'ms')
})
```

Without `onCapacity`, handle `error.code === 'connection_capacity'` and wait for `error.retryAfterMs`. Raw HTTP clients can use the `Retry-After` header in seconds. Other errors, including a full or locked room, require their own handling.
