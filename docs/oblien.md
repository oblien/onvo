# Run rooms on Oblien

Start with one room VM in a dedicated namespace. The site, its identity provider and its database remain yours. The gateway and the room server can run on separate VMs. The room server only needs a private address.

## Credentials

| Secret | Where it lives | What it can do |
| --- | --- | --- |
| `OBLIEN_TOKEN` | Deployment system | Provision a VM in your namespace. Use a narrowly scoped deployment credential. |
| VM credential | Secret delivery job | Set the room secret on the selected VM once it boots. |
| `ONVO_API_KEY` | Site backend and room VM | Issue and revoke player grants, read counts and drain this server. Generate a separate 32-byte random key. |
| `ONVO_LIVEKIT` (optional) | Room VM secret file | Issue temporary microphone and listen permissions using your LiveKit service. |
| Player grant | Browser memory | Enter rooms for the authorized game until expiry. |

## Prepare the worker

[Build the room image](self-hosted.md#docker) from your installed SDK. Register the prepared image privately with Oblien and use its exact image reference. The container runs Node 24, with the package installed at `/app/node_modules/onvo-multiplayer`. It waits for the VM secret for up to five minutes before opening a listener. Re-inject the secret on a cold boot.

Create a private network in your namespace. Allow inbound TCP 4179 to group `rooms` only from the site backend and trusted HTTPS gateway. Give the public gateway a TLS domain. Forward only `/v3/play/` including WebSocket upgrades for `/v3/play/socket`. Preserve the Origin header. Keep `/v3/site/` on the private side behind TLS and the service key. Use a private TLS proxy or service mesh for the backend URL. Never route a management request through a player's browser.

## Provision

In your deployment project, install the [ONVO SDK](quickstart.md) and run `npm install oblien@^7.0.1`. For TypeScript, include the Node types for your runtime, for example `npm install -D @types/node@24`. Only `onvo-multiplayer/oblien` needs the optional Oblien peer. The following code prepares a request locally. It makes no allocation until you call `vms.create`.

```js
import { Oblien } from 'oblien'
import { roomVM } from 'onvo-multiplayer/oblien'

const infra = new Oblien({ token: process.env.OBLIEN_TOKEN })
const voice = Boolean(process.env.ONVO_LIVEKIT)
const spec = roomVM({
  voice,
  namespace: 'rally-team',
  network: 'rally-private',
  hostname: 'rooms-01',
  image: process.env.ROOMS_IMAGE,
  requestId: process.env.PROVISION_REQUEST_ID,
  region: process.env.ROOMS_REGION,
  games: ['rally'],
  origins: ['https://race.example.com'],
})
```

Pick a region from `infra.vms.listRegions()`. Check capacity with the same namespace and VM size. Persist a unique request ID before creating a VM. A retry of that allocation must reuse the ID. VM creation can incur charges.

```js
const vm = await infra.vms.create(spec)
const runtime = await infra.vms.get(vm.id)
if (runtime.namespace !== spec.namespace) throw Error('Unexpected VM namespace')
// Obtain a VM-scoped token for this exact VM in your secret delivery job.
const delivery = new Oblien({ token: process.env.OBLIEN_VM_TOKEN })
const secrets = delivery.vm(vm.id).secrets
await secrets.set('ONVO_API_KEY', process.env.ONVO_API_KEY)
if (voice) await secrets.set('ONVO_LIVEKIT', process.env.ONVO_LIVEKIT)
```

For [voice chat](voice.md), configure the `ONVO_LIVEKIT` JSON secret in your deployment job. The room VM waits for both files when `voice` is true. Its internet access is off. Give it a private route to the LiveKit management endpoint. Players use the public signaling address and WebRTC ports of the media server. The room VM never handles audio packets.

Check `GET /healthz` over the private network before routing traffic. Test a real room from two clients. The server binds to port 4179. Its initial safety limits are 64 rooms, 128 sockets and 256 active grants. Adjust `ONVO_MAX_ROOMS`, `ONVO_MAX_SOCKETS` and `ONVO_MAX_GRANTS` after measuring your games. Hard ceilings are 1024, 4096 and 16384 respectively. Benchmark your own game before raising the limits.

## Connect your backend

Use your private HTTPS address ending in `/v3` and the secret delivered to the VM. Check readiness from your backend before issuing the first player grant.

```js
import { createMultiplayer } from 'onvo-multiplayer/server'

const rooms = createMultiplayer({
  endpoint: process.env.ROOMS_INTERNAL_URL,
  apiKey: process.env.ONVO_API_KEY,
})
const status = await rooms.stats()
if (status.draining) throw Error('This room server is draining')
```

[Issue a grant for your signed-in player](quickstart.md#connect-your-own-backend). The browser only needs that grant and the public gateway. For an existing game hosted by ONVO, [use the ONVO API](onvo-api.md) without provisioning a VM.

## Scaling and safe removal

ONVO runs separate HTTPS admission servers, WSS gateways and private room writers. A shared routing registry and a reservation store assign new rooms and route reconnects to the original writer. Only a worker receives its gameplay frames. ONVO also keeps a checkpoint service for worker recovery.

The single-VM setup in this repository has an in-memory directory. Use one instance per isolated game group. Putting two independent instances behind a round-robin proxy will split rooms and break reconnects. A shared multi-worker fleet requires the routing and admission layers described above.

Use the [management client](quickstart.md#connect-your-own-backend) to [read current room metrics](metrics.md). When retiring a VM, stop assigning new rooms with `await rooms.drain()`. Keep its existing player routes and reconnect path available. Check `await rooms.stats()` until rooms, pending tickets and sockets all reach zero. Recheck before stopping the VM. Use `await rooms.drain(false)` to cancel. A process restart discards all local state.

### Plan capacity

`planRoomCapacity` uses the same `oblien/autoscaling` planner and thresholds as ONVO. Calling it costs no API request and changes no VMs. Use it for a fleet with a shared directory or for operator recommendations. Give one controller responsibility for each fleet. Keep the previous sample time and the returned timers between calls.

```js
import { planRoomCapacity } from 'onvo-multiplayer/oblien'

// Sample every 5 seconds. Use a monotonic clock for all times in this example.
let timers = {}
let lastSampleAt = 0
function tick({ ready, running, complete, active, queued, seatsPerVM, canDrain }) {
  const now = Math.floor(performance.now())
  const decision = planRoomCapacity({ min: 1, max: 4 }, {
    now, lastSampleAt, complete, running, ready,
    load: active / seatsPerVM,
    demand: (active + queued) / seatsPerVM,
    allowDrain: canDrain,
  }, timers)
  lastSampleAt = now
  timers = decision.timers
  return decision.action
}
```

Measure sustainable `seatsPerVM` under real game traffic. Include pending starts in `running`. Count only healthy writers in `ready`. Pass `complete: false` on missing metrics. Set `canDrain` only when an idle writer can safely be withdrawn. The defaults wait 30 seconds at 90% demand to suggest adding capacity, and five minutes below 50% of remaining capacity to suggest draining. Missing more than 20 seconds resets the observation window. A readiness shortfall below the minimum can trigger an immediate add.

Handle `hold` without doing anything. For `add`, persist one allocation intent and its idempotency key before contacting Oblien. Reuse that key for retries, count a pending VM once and enforce your spending limit. Reset the high timer when the intent is recorded. For `drain`, recheck current ownership, occupancy and available capacity before retiring a writer. The SDK never stops or pays for a VM on its own.
