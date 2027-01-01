# Room metrics and player analytics

Use `stats()` to see whether a room server has space for more games and when it is safe to restart. For questions like “How many players came back this week?” collect session events in your application. The standalone SDK keeps current server counts in memory. It sends no player activity to the ONVO creator dashboard.

## Read the room server

Run this in a trusted process. `rooms` can be the [embedded server](self-hosted.md#inside-an-existing-nodejs-application) or the [private management client](quickstart.md#connect-your-own-backend). Both return the same fields.

```js
async function sample(rooms) {
  const { rooms: open, sockets, tickets, grants, draining } = await rooms.stats()
  return { at: Date.now(), open, sockets, tickets, grants, draining }
}
```

| Field | What it counts right now | How to use it |
| --- | --- | --- |
| `rooms` | Rooms held by this process across its games | Compare with the room limit. An empty room may still be reserved. |
| `sockets` | Open room connections | Watch connection capacity. One person can have several connections. |
| `tickets` | Admission tickets still held by the service | A sustained rise can indicate a problem between admission and the WebSocket connection. |
| `grants` | Player grants held by the service | Compare with the grant limit. A grant can exist before a player joins and after they leave. |
| `draining` | Whether new room creation has been paused | Keep existing routes available while players finish. |

Collect one sample per process at a fixed interval from your monitoring service. Use a stable instance label. Record a failed read as missing. Summing successive samples would count long-lived connections repeatedly. Never expose the service key or `/v3/site/` to browsers.

`GET /healthz` returns HTTP 200 when accepting rooms and 503 while draining. Report readiness separately from process health. A draining server may still have connected players. Check [safe removal and capacity planning](oblien.md#scaling-and-safe-removal) before replacing it.

## Measure play on your own site

These are suggested definitions for your own analytics. Choose a stable session ID on your backend and keep it through reconnects.

| Question | Record in your application |
| --- | --- |
| How many people opened the game? | Record one open per successful game load, even if the visitor stays in the lobby. |
| How often did they play? | Record a play when a participant starts a round. Deduplicate by game, round and player. Count spectators separately. |
| How many unique players? | Count distinct pseudonymous player IDs with a play during the selected period. A seat ID only has meaning in its room. |
| How long did they play? | Track active intervals while playing. Pause on disconnect, inactivity or a hidden tab. Bound the last interval with a heartbeat timeout and merge overlaps for the same player. |
| Did they come back? | Choose a time zone and compare a first-play cohort with the same players active on a later day. |

For example, one player finishes a 90-second round and a 30-second round. That is one unique player, two plays, 120 seconds of total play time and 60 seconds per play. A reconnect midway through the first round preserves the round ID.

Record an accepted action once at its source. Counting the same room event on every receiving browser multiplies totals by audience size. Deduplicate retries, honor your consent settings and keep chat text, audio, tokens and display names out of telemetry. Validate events used for rankings or payouts on your backend.

## Games hosted on ONVO

For a game published through ONVO, open **My games**, choose the game and open **Analytics**. ONVO handles collection in its player. The [custom domain option](custom-domains.md) keeps that player and its sign-in flow. Running the multiplayer server on your own site does not register a game with ONVO.
