# Run rooms on Oblien

Start with one room VM in a dedicated namespace. The site, its identity provider and its database remain yours. The gateway and the room server can run on separate VMs. The room server only needs a private address.

## Credentials

| Secret | Where it lives | What it can do |
| --- | --- | --- |
| `OBLIEN_TOKEN` | Deployment system | Provision a VM in your namespace. Use a narrowly scoped deployment credential. |
| VM credential | Secret delivery job | Set the room secret on the selected VM once it boots. |
| `ONVO_API_KEY` | Site backend and room VM | Issue and revoke player grants, read counts and drain this server. Generate a separate 32-byte random key. |
| Player grant | Browser memory | Enter rooms for the authorized game until expiry. |

## Prepare the worker

Run `npm pack`, then build a private image from the SDK and the [example Dockerfile](../examples/Dockerfile). Register the prepared image with Oblien and use its exact image reference. The container runs Node 24, with the package installed at `/app/node_modules/onvo`. It waits for the VM secret for up to five minutes before opening a listener. Re-inject the secret on a cold boot.

Create a private network in your namespace. Allow inbound TCP 4179 to group `rooms` only from the site backend and trusted HTTPS gateway. Give the public gateway a TLS domain. Forward only `/v3/play/` including WebSocket upgrades for `/v3/play/socket`. Preserve the Origin header. Keep `/v3/site/` on the private side behind TLS and the service key. Use a private TLS proxy or service mesh for the backend URL. Never route a management request through a player's browser.

## Provision

Install the official `oblien` SDK in your deployment project. The following code prepares a request locally. It makes no allocation until you call `vms.create`.

```js
import { Oblien } from 'oblien'
import { roomVM } from 'onvo/oblien'

const infra = new Oblien({ token: process.env.OBLIEN_TOKEN })
const spec = roomVM({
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
await delivery.vm(vm.id).secrets.set('ONVO_API_KEY', process.env.ONVO_API_KEY)
```

Check `GET /healthz` over the private network before routing traffic. Test a real room from two clients. The server binds to port 4179. Its initial safety limits are 64 rooms, 128 sockets and 256 active grants. Adjust `ONVO_MAX_ROOMS`, `ONVO_MAX_SOCKETS` and `ONVO_MAX_GRANTS` after measuring your games. Hard ceilings are 1024, 4096 and 16384 respectively. These are admission limits, not throughput guarantees.

## Scaling and safe removal

ONVO runs separate HTTPS admission servers, WSS gateways and private room writers. A shared routing registry and a reservation store assign new rooms and route reconnects to the original writer. Only a worker receives its gameplay frames. ONVO also keeps a checkpoint service for worker recovery.

The single-VM setup in this repository has an in-memory directory. Use one instance per isolated game group. Putting two independent instances behind a round-robin proxy will split rooms and break reconnects. A shared multi-worker fleet requires the routing and admission layers described above.

Use `createMultiplayer().stats()` on your backend for rooms, tickets, grants, sockets and drain status. When retiring a VM, stop assigning new rooms with `await control.drain()`. Keep its existing player routes and reconnect path available. Check `stats()` until rooms, pending tickets and sockets all reach zero. Recheck before stopping the VM. Use `await control.drain(false)` to cancel. A process restart discards all local state.
