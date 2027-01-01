# Rooms, players and game state

Start with the browser client from the [multiplayer quickstart](quickstart.md#connect-a-browser). Give each player their own grant. The room server checks membership and permissions on every command.

## Build a lobby

Show the room name, `playing` count and `capacity` from `await client.rooms.list()`. The list includes rooms visible to the current game. A room can fill up between listing and joining. Disable the clicked button while the request is pending and show the result before offering another action.

```js
// Each action runs on a separate player's client.
const create = () => client.rooms.create({ name: 'Rally', capacity: 4, chat: true })
const join = id => client.rooms.join(id)
const watch = id => client.rooms.join(id, { spectator: true })
```

Use `room.id` for an invite. A room ID identifies a destination. The recipient still needs a grant for the same game and must meet the room's admission rules. For a private lobby, use `listed: false` to hide it from discovery and `requiresApproval: true` to review entrants.

## Show players and messages

Pass a joined room and your UI callbacks to this helper. Draw the current snapshot immediately. Subscribe once per room and call the returned function on exit.

```js
function bindRoom(room, render, appendMessage) {
  const draw = () => {
    const s = room.getSnapshot()
    render({
      status: s.status,
      isHost: s.hostId === s.selfId,
      score: s.state?.score ?? 0,
      players: s.members.map(m => ({
        id: m.id,
        name: m.guestName ?? 'Player',
        connected: m.connected,
        watching: m.spectator,
        ready: m.ready,
      })),
    })
  }
  const off = room.subscribe(draw)
  const offChat = room.onChat(m => appendMessage(m.from, m.text))
  draw()
  return async () => {
    offChat()
    off()
    await room.leave()
  }
}
```

Render names and messages with `textContent`. `member.id` identifies a seat. `member.ownerId` groups seats for the same identity within one room. It changes across rooms. Keep your site's private IDs out of game state, labels and chat.

Call `await room.chat('Ready!')` to send a message. Use `await room.ready(true)` for a ready check that other players can see on the roster. See [voice chat](voice.md) to add a microphone button.

## Manage a room

Use the current snapshot to show controls to the host or a permitted moderator. Handle a rejected request if the host or permissions have changed since rendering.

| Goal | Action |
| --- | --- |
| Review a pending request | Read `snapshot.requests` and call `await room.decideRequest(request.id, true)` to accept or pass `false` to decline. |
| Lock the room | `await room.setLocked(true)`. Pass `false` to reopen it. |
| Assign a moderator | As host, call `await room.setModerator(seatId, true, ['mute', 'kick'])`. |
| Mute text or voice | `await room.mute(seatId, true, 'text')` or `await room.mute(seatId, true, 'voice')`. |
| Remove a seat | `await room.kick(seatId)`. To prevent rejoining this room, use `await room.ban(seatId)`. |
| Hand over hosting | `await room.transferHost(seatId)` before leaving. |
| Finish | `await room.leave()` exits your seat. The host can call `await room.end()` to close the room for everyone. |

Use `member.textMuted` and `member.voiceMuted` for separate mute controls. The combined `member.muted` flag is true only when both are muted. Check `snapshot.audience.canChat` and `snapshot.audience.canSpeak` before enabling the current player's controls.

## Sync a score

The host writes the shared snapshot. Every player can read it, including a player who joins after the last point. For this demo the score is the entire state. If your game has more fields, preserve them when replacing the snapshot.

```js
async function addPoint(room) {
  const s = room.getSnapshot()
  if (s.status !== 'connected' || s.hostId !== s.selfId) return
  const score = s.state?.score ?? 0
  await room.setState({ score: score + 1 }, s.version)
}
```

The version guards against overwriting a newer score. Serialize writes and recheck the current snapshot after a conflict. Treat every player action as untrusted. Keep competitive scores, purchases, rewards and durable progress on your backend.

| Kind of update | Send | Receive |
| --- | --- | --- |
| Current score or round | `room.setState(next, version)` from the host | `room.subscribe` and `room.getSnapshot()` |
| One action such as a jump | `await room.send('jump', { x: 5 }, { to: 'host' })` | `room.onEvent`. Validate the sender, payload and game rules. |
| Continuous movement | `room.sync('pose', { x: 5, y: 1 })` | `room.onSignal`. New samples can replace older ones. |
| Text message | `await room.chat('Ready!')` | `room.onChat` |

## Test recovery

1. Join from two sessions. Give the host a point and confirm both screens show the same score.
2. Join from a third session. Verify the current score appears without replaying old events.
3. Interrupt one connection briefly. Pause inputs while `status` is `reconnecting`. On `connected` redraw from the snapshot. On `closed` clean up and return to the lobby.
4. Sign out through your backend and [revoke the player's grants](quickstart.md#connect-your-own-backend). Check that the old grant cannot join again. Confirm the [server counts](metrics.md) settle after everyone leaves.
