import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { Rooms, Refused, labLimits, workerLimits } from '../runtime/modules/play/rooms.js';
import { admissionPolicy, benefits } from '../runtime/modules/play/room-policy.js';
import { attachRoomSockets, playApi } from '../runtime/modules/play/transport.js';
import { requests } from '../src/http.js';
import type { LiveKitOptions, MultiplayerOptions, MultiplayerService, RoomServer, RoomServerOptions, RoomStats, RoomVoice, SiteGrant, SiteGrantOptions, SiteUser } from './api.js';

export async function liveKit(input: LiveKitOptions): Promise<RoomVoice> {
  if (!input || ![input.apiKey, input.secret, input.url].every(s => typeof s === 'string' && s && !/\s/.test(s)))
    throw new TypeError('Expected LiveKit URL, API key and secret');
  if (input.serviceUrl !== undefined) {
    const url = new URL(input.serviceUrl);
    const privateHost = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.internal');
    if (url.username || url.password || url.search || url.hash ||
        !(url.protocol === 'https:' || (url.protocol === 'http:' && privateHost)))
      throw new TypeError('Use HTTPS or a private HTTP LiveKit service address');
  }
  const { VoiceService, voiceConfig } = await import('../runtime/modules/play/voice.js');
  const config = voiceConfig({
    ONVO_LIVEKIT_URL: input.url, ONVO_LIVEKIT_SERVICE_URL: input.serviceUrl,
    ONVO_LIVEKIT_API_KEY: input.apiKey, ONVO_LIVEKIT_API_SECRET: input.secret,
  });
  if (!config) throw new TypeError('Missing LiveKit configuration');
  const service = new VoiceService(config);
  // Expose only room voice operations. Keep credential material out of serialization.
  return {
    get canModerate() { return service.canModerate; },
    issue: service.issue.bind(service),
    retire: service.retire.bind(service),
  };
}

function checkKey(key: string) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(key) || /^(obl_|onvo_mcp_)/.test(key))
    throw new TypeError('Expected a separate random room service key of at least 32 base64url characters');
}

export function createMultiplayer({ endpoint, apiKey }: MultiplayerOptions): MultiplayerService {
  checkKey(apiKey);
  const request = requests(endpoint, () => apiKey);
  return {
    issueGrant: input => request<SiteGrant>('/site/grants', 'POST', input),
    async revokeUser(input) { await request('/site/revoke', 'POST', input); },
    stats: () => request<RoomStats>('/site/stats'),
    async drain(value = true) { await request('/site/drain', 'POST', { draining: value }); },
  };
}

function allowedOrigin(origin: string) {
  const url = new URL(origin);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (origin !== url.origin || origin.includes('*') ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:')))
    throw new TypeError('Expected an exact HTTPS origin or HTTP on loopback');
  return origin;
}

export function createRoomServer(options: RoomServerOptions): RoomServer {
  if (!Array.isArray(options.games) || !options.games.length ||
      options.games.some(id => typeof id !== 'string' || !/^[a-z0-9_-]{1,64}$/.test(id)))
    throw new TypeError('Provide at least one valid game ID');
  if (!Array.isArray(options.origins) || !options.origins.length) throw new TypeError('Missing website origins');
  if (options.voice !== undefined && (!options.voice || typeof options.voice.issue !== 'function' ||
      typeof options.voice.retire !== 'function' || typeof options.voice.canModerate !== 'boolean'))
    throw new TypeError('Expected a voice provider. Use await liveKit(options).');
  const games = new Set(options.games);
  const origins = new Set(options.origins.map(allowedOrigin));
  const allow = (origin?: string) => origin === undefined || origins.has(origin);
  const limits = { ...labLimits };
  for (const key of ['rooms', 'grants', 'sockets'] as const) {
    const n = options.limits?.[key] ?? limits[key];
    if (!Number.isSafeInteger(n) || n < 1 || n > workerLimits[key]) throw new RangeError('Invalid limit for ' + key);
    limits[key] = n;
  }
  const rooms = new Rooms(undefined, undefined, options.voice, '', limits);
  const secret = randomBytes(32);
  let closed = false;
  function subject(input: SiteUser) {
    if (closed) throw new Error('Room server closed');
    if (!input || !games.has(input.gameId)) throw new Refused('invalid_game', 400);
    if (typeof input.userId !== 'string' || !input.userId.trim() || input.userId.length > 256)
      throw new Refused('invalid_user', 400);
    return 'site-' + createHmac('sha256', secret).update(JSON.stringify([input.gameId, input.userId])).digest('hex');
  }
  function issueGrant(input: SiteGrantOptions) {
    const key = subject(input);
    const ttl = input.ttlSeconds ?? admissionPolicy.grantSeconds;
    if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > benefits.free.lifetimeSeconds!)
      throw new Refused('invalid_lifetime', 400);
    const { displayName } = input;
    if (displayName !== undefined && (typeof displayName !== 'string' || displayName.length > 128))
      throw new Refused('invalid_guest_name', 400);
    return rooms.localGrant(input.gameId, key, ttl, { displayName });
  }
  function revokeUser(input: SiteUser) {
    const key = subject(input);
    rooms.revokeLocalMember(input.gameId, key);
  }

  function stats() {
    const { rooms: count, grants, tickets } = rooms.metrics();
    return { rooms: count, sockets: sockets?.size() ?? 0, grants, tickets, draining: rooms.draining };
  }
  function drain(value = true) { rooms.draining = value; }
  const app = new Hono();
  app.get('/healthz', c => c.json({ ready: !rooms.draining }, rooms.draining ? 503 : 200));
  app.onError((error, c) => error instanceof Refused
    ? c.json({ error: { code: error.code } }, error.status)
    : c.json({ error: { code: 'internal_error' } }, 500));
  app.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
    c.header('Vary', 'Origin');
  });
  // This route is optional, separate from the public listener's CORS surface.
  if (options.apiKey !== undefined) {
    checkKey(options.apiKey);
    const key = Buffer.from('Bearer ' + options.apiKey);
    app.use('/v3/site/*', async (c, next) => {
      const provided = Buffer.from(c.req.header('authorization') ?? '');
      if (c.req.header('origin') !== undefined || key.length !== provided.length || !timingSafeEqual(key, provided))
        throw new Refused('unauthorized', 401);
      await next();
    }, bodyLimit({ maxSize: 4096 }));
    app.post('/v3/site/grants', async c =>
      c.json({ data: issueGrant(await c.req.json().catch(() => null)) }, 201));
    app.post('/v3/site/revoke', async c => {
      revokeUser(await c.req.json().catch(() => null));
      return c.json({ data: { ok: true } });
    });
    app.get('/v3/site/stats', c => c.json({ data: stats() }));
    app.post('/v3/site/drain', async c => {
      const body = await c.req.json().catch(() => null);
      if (typeof body?.draining !== 'boolean') throw new Refused('invalid_body', 400);
      drain(body.draining);
      return c.json({ data: { ok: true } });
    });
  }
  app.use('/v3/play/*', async (c, next) => {
    const origin = c.req.header('origin');
    if (!allow(origin)) throw new Refused('origin_denied');
    if (c.req.method === 'OPTIONS') {
      if (origin) c.header('Access-Control-Allow-Origin', origin);
      c.header('Access-Control-Allow-Methods', 'GET, POST');
      c.header('Access-Control-Allow-Headers', 'authorization, content-type');
      c.header('Access-Control-Max-Age', '600');
      return c.body(null, 204);
    }
    await next();
    if (origin) c.header('Access-Control-Allow-Origin', origin);
  });
  // The worker RPC interface must never be mounted on a public server.
  const play = playApi(rooms);
  app.all('/v3/play/*', c => play.fetch(c.req.raw));
  const server = createServer(getRequestListener(app.fetch, { overrideGlobalObjects: false }));
  let sockets: ReturnType<typeof attachRoomSockets> | undefined;
  let starting = false;
  let closing: Promise<void> | undefined;
  return {
    issueGrant, revokeUser, stats, drain,
    async listen(port = 0, host = '127.0.0.1') {
      if (closed || starting) throw new Error('This room server can only start once');
      starting = true;
      server.listen(port, host);
      await once(server, 'listening');
      if (closed) {
        server.close();
        throw new Error('Room server closed');
      }
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected TCP');
      sockets = attachRoomSockets(server, rooms, (_, origin) => allow(origin));
      return { port: address.port };
    },
    close() {
      closed = true;
      if (closing) return closing;
      rooms.setVoiceSuspended(true);
      sockets?.disconnectAll();
      sockets?.close();
      closing = new Promise<void>(resolve => {
        if (!server.listening) return resolve();
        server.close(() => resolve());
        server.closeAllConnections();
      });
      return closing;
    },
  };
}
