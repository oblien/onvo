import { type Server } from 'node:http';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { Value } from '@sinclair/typebox/value';
import { Type as T, type Static, type TSchema } from '@sinclair/typebox';
import { WebSocket, WebSocketServer } from 'ws';
import { LatencyWindow } from './latency.js';
import { SwitchRelease } from './game-switch.js';
import { Auth, Command, Control, Create, DataRequest, Empty, Join, Signal } from './protocol.js';
import type { Grant } from './rooms.js';
import { Rooms, Refused } from './rooms.js';

async function body<T extends TSchema>(c: Context, schema: T): Promise<Static<T>> {
  const json: unknown = await c.req.json().catch(() => undefined);
  if (!Value.Check(schema, json)) throw new Refused('invalid_body', 400);
  return json;
}

/** Bind an upgraded stream to its selected room worker. The peer must still
 * present a valid one-use ticket before it can exchange game data. */
export function attachRoomPeer(ws: WebSocket, rooms: Rooms) {
  let binding: ReturnType<Rooms['bind']> | undefined;
  let lastId = 0;
  let departing = false;
  let windowStart = Date.now();
  let rate = 0;
  const deadline = setTimeout(() => ws.close(4000, 'auth_timeout'), 3000);
  ws.on('error', () => ws.terminate());
  ws.on('close', () => {
    clearTimeout(deadline);
    if (binding) rooms.disconnect(binding, ws);
  });
  ws.on('message', (raw, binary) => {
    // Motion already on the wire must not close a socket waiting for the
    // durable leave/end acknowledgement.
    if (departing || (binding && binding.seat.ws !== ws)) return;
    if (!rooms.serving()) return ws.terminate();
    if (ws.readyState !== WebSocket.OPEN) return;
    if (Date.now() - windowStart >= 1000) {
      windowStart = Date.now();
      rate = 0;
    }
    if (++rate > 80) {
      ws.close(4000, 'rate_limited');
      return;
    }
    if (binary) {
      if (!binding?.seat.joined || !Buffer.isBuffer(raw)) {
        ws.close(4000, 'not_admitted');
        return;
      }
      try {
        rooms.binary(binding, ws, raw);
      } catch {
        ws.close(4000, 'invalid_motion');
      }
      return;
    }
    let frame: unknown;
    try {
      frame = JSON.parse(raw.toString());
    } catch {
      ws.close(4000, 'invalid_json');
      return;
    }
    if (!binding) {
      if (!Value.Check(Auth, frame)) {
        ws.close(4000, 'auth_required');
        return;
      }
      try {
        binding = rooms.bind(ws, frame.ticket, frame.motion === 1, frame.handoff === 1);
        if (rooms.journal) void rooms.journal.flush().catch(() => ws.terminate());
        clearTimeout(deadline);
      } catch {
        ws.close(4000, 'invalid_ticket');
      }
      return;
    }
    // A waiting socket receives no world traffic and cannot issue commands.
    if (!binding.seat.joined) {
      ws.close(4000, 'not_admitted');
      return;
    }
    if ((frame as { type?: string })?.type === 'signal') {
      if (Buffer.byteLength(raw as Buffer) > 2048 || !Value.Check(Signal, frame)) {
        ws.close(4000, 'invalid_signal');
        return;
      }
      rooms.signal(binding, ws, frame);
      return;
    }
    if (!Value.Check(Command, frame)) {
      ws.close(4000, 'invalid_command');
      return;
    }
    const ack = (error?: string, access?: unknown) => {
      if (ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({ type: 'ack', id: frame.id, error, access }));
    };
    if (Number(frame.id) <= lastId) {
      ack('duplicate');
      return;
    }
    lastId = Number(frame.id);
    try {
      if (frame.type === 'voice') {
        void rooms.voice(binding, ws).then(
          (grant) => ack(undefined, grant),
          (error) => ack(error instanceof Refused ? error.code : 'voice_unavailable'),
        );
        return;
      }
      rooms.apply(binding, ws, frame);
      departing = frame.type === 'leave' || frame.type === 'end';
      // Leaving and ending acknowledge before closing the socket.
      if (frame.type !== 'leave' && frame.type !== 'end') {
        if (rooms.journal && !['event', 'chat', 'react', 'state'].includes(frame.type))
          void rooms.journal.flush().then(
            () => ack(),
            () => ws.terminate(),
          );
        else ack();
      }
    } catch (error) {
      if (error instanceof Refused) ack(error.code);
      else ws.close(1011, 'internal_error');
    }
  });
}

/** Shared HTTP contract. The embedding server owns guest identity issuance. */
export function playApi(rooms: Rooms, identify?: (c: Context) => Grant) {
  const app = new Hono();
  app.use('*', bodyLimit({ maxSize: 4096 }));
  app.onError((error, c) => {
    if (error instanceof Refused) return c.json({ error: { code: error.code } }, error.status);
    return c.json({ error: { code: 'internal_error' } }, 500);
  });
  const play = app.basePath('/v3/play/:game');
  play.use('*', async (c, next) => {
    if (!/^[a-z0-9_-]{1,64}$/.test(c.req.param('game') ?? '')) throw new Refused('invalid_game', 400);
    if (!rooms.serving()) throw new Refused('worker_unavailable', 503);
    await next();
    if (
      rooms.journal &&
      c.req.method === 'POST' &&
      c.res.ok &&
      /\/rooms(?:\/prepare|\/[a-f0-9]+\/(?:control|renew|resume|apply-plus))?$/.test(c.req.path)
    ) {
      // A failed commit after allocation must never trigger gateway replay.
      try {
        await rooms.journal.flush();
      } catch {
        throw new Refused('checkpoint_unavailable', 503);
      }
    }
    if (identify && c.req.method === 'POST' && c.res.ok) {
      const room = /\/rooms\/([a-f0-9]{20})\/(?:join|renew|resume)$/.exec(c.req.path)?.[1];
      const creator = room && rooms.creator(room);
      if (creator) c.header('x-onvo-creator', creator);
    }
  });
  const grant =
    identify ?? ((c: Context) => rooms.authorize(c.req.param('game')!, c.req.header('authorization')));
  play.get('/rooms', (c) => c.json({ data: rooms.list(grant(c)) }));
  play.post('/rooms', async (c) => c.json({ data: rooms.create(grant(c), await body(c, Create)) }, 201));
  play.post('/rooms/:id/info', async (c) => {
    await body(c, Empty);
    const data = rooms.info(grant(c), c.req.param('id'),
      identify ? (uid) => c.header('x-onvo-invite-host', String(uid)) : undefined,
    );
    return c.json({ data });
  });
  play.post('/rooms/:id/join', async (c) =>
    c.json({
      data: rooms.enter(grant(c), c.req.param('id'), false, await body(c, Join)),
    }),
  );
  play.post('/rooms/:id/resume', async (c) =>
    c.json({
      data: rooms.enter(grant(c), c.req.param('id'), true, await body(c, Empty)),
    }),
  );

  if (identify) {
    play.post('/rooms/:id/switch', async (c) => {
      const release = await body(c, SwitchRelease);
      return c.json({ data: await rooms.switchGame(grant(c), c.req.param('id'), release) });
    });
    play.post('/rooms/:id/handoff', async (c) => {
      await body(c, Empty);
      return c.json({ data: rooms.handoff(grant(c), c.req.param('id')) });
    });
    const ReportTarget = T.Object({ target: T.Optional(T.String({ pattern: '^[a-f0-9]{20}$' })) },
      { additionalProperties: false });
    play.post('/rooms/:id/report-target', async (c) => {
      const { target } = await body(c, ReportTarget);
      return c.json({ data: rooms.reportTarget(grant(c), c.req.param('id'), target) });
    });
    play.post('/rooms/:id/apply-plus', async (c) => {
      await body(c, Empty);
      return c.json({ data: rooms.applyPlus(grant(c), c.req.param('id')) });
    });
    play.post('/rooms/:id/public-seats', (c) =>
      c.json({ data: rooms.publicSeats(grant(c), c.req.param('id')) }),
    );
    play.post('/rooms/:id/renew', async (c) => {
      await body(c, Empty);
      return c.json({ data: rooms.renew(grant(c), c.req.param('id')) });
    });
    play.post('/rooms/:id/data', async (c) =>
      c.json({ data: rooms.data(grant(c), c.req.param('id'), await body(c, DataRequest)) }),
    );
    play.post('/rooms/prepare', async (c) =>
      c.json({ data: rooms.prepare(grant(c), await body(c, Create)) }, 201),
    );
    play.post('/rooms/:id/control', async (c) =>
      c.json({ data: rooms.manage(grant(c), c.req.param('id'), await body(c, Control)) }),
    );
    play.post('/rooms/:id/roster', (c) => c.json({ data: rooms.manage(grant(c), c.req.param('id')) }));
  }
  return app;
}

export function attachRoomSockets(
  server: Server,
  rooms: Rooms,
  allowed: (host?: string, origin?: string, key?: string | string[]) => boolean,
) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
  const awaitingPong = new WeakMap<WebSocket, number>();
  const heartbeatRtt = new LatencyWindow();
  // Share the cleanup clock. Each client still gets ten seconds to pong,
  // but a full worker no longer writes thousands of pings in one callback.
  const sweepMs = 200;
  const heartbeats = Array.from({ length: 10_000 / sweepMs }, () => new Set<WebSocket>());
  let assigned = 0,
    tick = 0;
  server.on('upgrade', (req, stream, head) => {
    if (
      !rooms.serving() ||
      !allowed(req.headers.host, req.headers.origin, req.headers['x-onvo-worker']) ||
      req.url !== '/v3/play/socket' ||
      sockets.clients.size >= rooms.limits.sockets
    ) {
      stream.destroy();
      return;
    }
    sockets.handleUpgrade(req, stream, head, (ws) => {
      const lane = heartbeats[assigned++ % heartbeats.length]!;
      lane.add(ws);
      ws.once('close', () => lane.delete(ws));
      ws.on('pong', () => {
        const start = awaitingPong.get(ws);
        if (start === undefined) return;
        awaitingPong.delete(ws);
        heartbeatRtt.record(performance.now() - start);
      });
      attachRoomPeer(ws, rooms);
    });
  });
  const stopMotion = rooms.startMotionClock();
  const cleanup = setInterval(() => {
    rooms.sweep();
    for (const ws of heartbeats[tick++ % heartbeats.length]!) {
      if (awaitingPong.has(ws)) ws.terminate();
      else if (ws.readyState === WebSocket.OPEN) {
        awaitingPong.set(ws, performance.now());
        ws.ping();
      }
    }
  }, sweepMs);
  return {
    size: () => sockets.clients.size,
    rttP95Ms: () => heartbeatRtt.p95(),
    disconnectAll() {
      for (const ws of sockets.clients) ws.terminate();
    },
    close() {
      clearInterval(cleanup);
      stopMotion();
      // Checkpointed seats survive a worker restart. 4002 permanently closes
      // the SDK session, so reserve it for a room that cannot be resumed.
      for (const ws of sockets.clients) {
        if (rooms.journal) ws.close(1012, 'restart');
        else ws.close(4002, 'ended');
      }
      sockets.close();
    },
  };
}
