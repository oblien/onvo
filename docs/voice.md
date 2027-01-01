# Add voice chat

An ONVO room can carry text, movement and shared game state on its own. For audio, connect a separate LiveKit media server. The game browser talks directly to LiveKit over WebRTC. The room server controls who can listen and speak. Use the same setup on [Oblien](oblien.md) or [your own host](self-hosted.md).

## Configure the room server

For Node.js, install `npm install livekit-server-sdk@^2.21.0` in the server project. The example Docker image includes this dependency. Keep the following configuration in your server's secret manager.

```js
const config = {
  url: 'wss://voice.example.com',
  apiKey: process.env.LIVEKIT_API_KEY,
  secret: process.env.LIVEKIT_API_SECRET,
  serviceUrl: 'http://voice.internal:7880',
}
```

- `url` is the browser signaling endpoint. Provide a trusted WSS certificate and a working WebRTC media route for players. For local testing, use `ws://127.0.0.1:7880`.
- `apiKey` and `secret` belong to the LiveKit deployment. Use a secret of at least 32 characters. Keep them separate from the room service key.
- `serviceUrl` lets the room server retire old channels on mute, kick or leave. When omitted, the SDK derives the HTTP(S) endpoint from `url`. Use a reachable private endpoint on an isolated VM. Plain HTTP is accepted only on loopback or a `.internal` hostname.

For a separate room service, store `JSON.stringify(config)` as the `ONVO_LIVEKIT` secret or set `ONVO_LIVEKIT_FILE` to its file path. On Oblien set `voice: true` in `roomVM` and deliver that secret at boot. An embedded server accepts the same configuration directly.

```js
import { createRoomServer, liveKit } from 'onvo-multiplayer/server'

const server = createRoomServer({
  games: ['rally'],
  origins: ['https://race.example.com'],
  voice: await liveKit(config),
})
await server.listen(4179)
```

Leave the provider unset for text-only rooms. On a configured server the host can choose `client.rooms.create({ voice: false })` and enable audio later with `room.setVoiceEnabled(true)`. The provider does not change paid plan access for games running inside ONVO.

## Connect a player

Use a secure browser context. Call this after a player joins a room. The SDK connects listeners automatically when voice is enabled. Capture starts only when the player asks to turn on the mic.

```js
import { connectVoice } from 'onvo-multiplayer/voice'

function attachAudio(room, button, status) {
  const voice = connectVoice(room, {
    onHint: message => { status.textContent = message },
  })
  function render() {
    const s = voice.getSnapshot()
    const retry = !s.pending && (s.needsGesture || s.unavailable)
    button.hidden = !s.available
    button.disabled = !s.supported || !(s.allowed || s.pending || retry)
    button.textContent = s.pending ? 'Turn mic off' : retry ? 'Enable audio' : 'Turn mic on'
    button.setAttribute('aria-pressed', String(s.live))
  }
  button.onclick = () => {
    const s = voice.getSnapshot()
    if (!s.pending && (s.needsGesture || s.unavailable)) voice.retry()
    else voice.toggleMic()
  }
  const off = voice.subscribe(render)
  render()
  return () => {
    button.onclick = null
    off()
    voice.destroy()
  }
}
```

Call the returned cleanup function when your controls unmount. Closing the room also releases audio. For an embedded ONVO game use the player's built-in controls instead of attaching a second connection.

- `voice.toggleMute(seatId)` silences a peer for this listener. Hosts can use `await room.mute(seatId, true, 'voice')` to prevent a player from speaking to everyone.
- `onSpeakers` provides a function to read each seat's speaking and mute state. Pass `onLevel` for a local mic meter. Use `onInputs` and `voice.selectInput(deviceId)` for a device picker.
- A player who denies microphone permission can still listen, chat and play. Show `onHint` text and let the player retry.

## Verify with two players

Run a local LiveKit instance with loopback signaling and reachable WebRTC ports. In the SDK checkout, set `ONVO_DEMO_VOICE` to its `ws://127.0.0.1:PORT` address and provide `ONVO_DEMO_KEY` and `ONVO_DEMO_SECRET` through your local environment. These variables are only for the loopback example.

Run `npm run demo` and open the printed URL in two tabs. Both should show **Listening** before either player requests mic permission. Turn on one mic, confirm the second player hears it, then turn it off and leave. To automate this with simulated audio in the SDK checkout, run `npm run build`, `npx playwright install chromium` and `npm run test:site` with the same demo variables. The test verifies actual incoming audio packets and microphone release.
