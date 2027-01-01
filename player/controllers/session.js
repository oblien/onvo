import { gameDocuments } from './storage.js';
import { createClient, createPlatform, OnvoError } from '../../src/index.ts';

// Account tokens and one-use tickets never cross the frame boundary.
const access = () => document.cookie.match(/(?:^|;\s*)onvo_access=([^;]+)/)?.[1];

// Pin the player to the browser session that mounted it. Only the API
// validates credentials. This guard prevents unintentional account switches.
function browserAccount() {
  const raw = access();
  if (!raw) return null;
  try {
    const part = decodeURIComponent(raw).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { sid, sub } = JSON.parse(atob(part));
    return sub === 'anon' ? null : { id: sub, session: sid || raw };
  } catch {
    return { session: raw };
  }
}
function browserSession() {
  return browserAccount()?.session ?? null;
}

function admission({ game, endpoint = location.origin + '/v3', getToken, firstParty }, identity) {
  let pending, restoring;
  let grantBlockedUntil = 0;
  function checkSession() {
    if (firstParty && identity !== browserSession()) throw Error('session_changed');
  }
  async function restore(expired = false) {
    if (!firstParty || !identity || (!expired && access())) return;
    restoring ??= fetch('/api/auth/refresh', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000) }).finally(() => {
      restoring = undefined;
    });
    const result = await restoring;
    if (!result.ok) throw Error(result.status >= 500 ? 'unavailable' : 'session_changed');
    checkSession();
  }
  async function create() {
    const version = game.version;
    let token = getToken;
    if (!token && firstParty && identity) {
      const account = createPlatform({
        endpoint,
        getAccessToken: () => {
          checkSession();
          return decodeURIComponent(access() || '');
        },
      });
      let grant;
      try {
        grant = await account.playGrant(game.game, version);
      } catch (error) {
        if (error.status !== 401) throw error;
        const refreshed = await fetch('/api/auth/refresh', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000) });
        if (!refreshed.ok || !access()) throw error;
        grant = await account.playGrant(game.game, version);
      }
      token = () => grant;
    }
    return createClient({ gameId: game.game, version, endpoint, getToken: token, handoff: !!firstParty });
  }
  async function ensure() {
    if (firstParty && identity && !access()) await restore();
    checkSession();
  }
  // Account actions belong to the top-level ONVO document. Never use a
  // game-supplied API origin or a play grant here, including after refresh.
  async function accountRequest(path, body, signal, retry = true) {
    if (!firstParty || !identity || window.self !== window.top) throw Error('account_required');
    await ensure();
    const token = decodeURIComponent(access() || '');
    if (!token) throw Error('session_changed');
    const timer = AbortSignal.timeout(24000);
    const request = await fetch('/v3/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + token, ...(body && { 'content-type': 'application/json' }) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.any ? AbortSignal.any([signal, timer]) : timer,
      cache: 'no-store', credentials: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer',
    });
    if (request.status === 401 && retry && !signal.aborted) {
      const refreshed = await fetch('/api/auth/refresh', { method: 'POST', redirect: 'error', signal: timer });
      if (refreshed.ok && !signal.aborted) return accountRequest(path, body, signal, false);
    }
    if (!request.ok) throw Object.assign(Error('account_action_unavailable'), { status: request.status });
    const { data } = await request.json();
    checkSession();
    return data;
  }
  async function use(fn, retry = true) {
    await ensure();
    // The lobby, room list and join button share one grant. Do not retry
    // through another panel or replay a room operation after a 429.
    const remaining = Math.ceil(grantBlockedUntil - performance.now());
    if (remaining > 0) throw new OnvoError('rate_limited', undefined, 429, remaining);
    try {
      pending ??= create().catch((error) => {
        pending = null;
        throw error;
      });
      const client = await pending;
      checkSession();
      return await fn(client);
    } catch (error) {
      if (error.code === 'rate_limited' && error.status === 429 && Number.isFinite(error.retryAfterMs)) {
        const delay = Math.min(60_000, Math.max(0, error.retryAfterMs));
        grantBlockedUntil = Math.max(grantBlockedUntil, performance.now() + delay);
      }
      if (['invalid_grant', 'unauthorized'].includes(error.code)) {
        pending = null;
        // The gateway rejects a stale grant before running the operation.
        if (retry && firstParty && identity && (!error.status || error.status === 401)) return use(fn, false);
      }
      throw error;
    }
  }
  return Object.assign(use, {
    ensure,
    async withInstances(fn) {
      if (!firstParty || window.self !== window.top) throw Error('unavailable');
      await ensure();
      const api = createPlatform({
        endpoint: location.origin + '/v3',
        getAccessToken: identity ? () => { checkSession(); return decodeURIComponent(access() || ''); } : undefined,
      });
      let value;
      try {
        value = await fn(api.instances);
      } catch (error) {
        if (!identity || error.status !== 401) throw error;
        // Reuse the same request ID and verify the original session after refresh.
        await restore(true);
        value = await fn(api.instances);
      }
      checkSession();
      return value;
    },
    feedback: (body, client_id, signal) =>
      accountRequest('games/' + encodeURIComponent(game.game) + '/feedback', { body, client_id }, signal),
    reportGame: (reason, signal) =>
      accountRequest('games/' + encodeURIComponent(game.game) + '/reports', { reason }, signal),
    reportCreator: (id, note, signal) =>
      accountRequest('reports', { target_type: 'user', target_id: Number(id), note }, signal),
    billing: (plan, signal) => accountRequest(plan ? 'subscriptions/checkout' : 'subscriptions/me', plan ? { plan } : undefined, signal),
    gift: (path, body, signal) => accountRequest('subscriptions/gifts/' + path, body, signal),
  });
}

// A single room subscription outlives every panel and viewport change.
export function createSession(options, events) {
  const { signal, endpoint = location.origin + '/v3' } = options;
  let { game } = options;
  const online = game.online && !options.solo && location.protocol !== 'file:';
  const identity = options.firstParty ? browserSession() : null;
  const catalog = () => createPlatform({ endpoint });
  let client, documents, storage, roomClient;
  // Room grants never authorize account saves, other rooms or a new identity.
  // Keep the grant that acquired this exact seat even if the lobby token rotates.
  async function inRoom(operation) {
    const active = roomClient;
    if (!active) throw new OnvoError('offline');
    await client.ensure();
    if (signal.aborted || active !== roomClient) throw new OnvoError('session_changed');
    return operation(active.rooms);
  }
  const soloId = crypto.randomUUID();
  let soloProfile = false, soloName;
  let solo = null,
    version = 0,
    room = null,
    session = crypto.randomUUID(),
    busy = false,
    generation = 0,
    subscriptions = [];
  function useGame(next) {
    game = next;
    const context = { ...options, game };
    client = admission(context, identity);
    documents = gameDocuments(context, client, Boolean(identity || options.getToken));
    storage = 'onvo:game:' + game.game + (options.solo ? ':preview' : '');
    version = 0;
    solo = null;
    try {
      solo = JSON.parse(localStorage.getItem(storage));
    } catch {}
  }
  useGame(game);
  const snapshot = () => room?.getSnapshot();
  const view = () => {
    const s = snapshot();
    if (!s)
      return {
        session,
        roomId: null,
        connection: busy ? 'joining' : 'solo',
        leaveReason,
        group: null,
        groupScope: null,
        voiceRange: null,
        rulesOnly: false,
        owners: {},
        soloProfile,
        names: { [soloId]: (soloProfile ? events.myName() : soloName) || events.name(soloId) },
        countries: {},
        creatorCountry: null,
        allowedCountries: [],
        collections: [],
        self: soloId,
        host: soloId,
        players: [soloId],
        seats: [soloId],
        data: solo,
        version,
        online: false,
        connected: !busy,
      };
    const seats = s.members.filter((m) => !m.spectator);
    return {
      session,
      roomId: s.id,
      connection: s.status,
      hostReturnAt: s.hostReturnAt,
      group: s.audience?.group ?? null,
      groupScope: s.audience?.scope ?? null,
      voiceRange: s.voice ? (s.channels?.range ?? null) : null,
      rulesOnly: s.audience?.rulesOnly ?? false,
      rates: s.rates,
      roomExpiresAt: s.policy?.expiresAt,
      owners: Object.fromEntries(s.members.map((m) => [m.id, m.ownerId])),
      identities: Object.fromEntries(
        s.members.map((m) => [m.id, m.anonymous ? 'anonymous' : m.guest ? 'guest' : 'public']),
      ),
      names: Object.fromEntries(s.members.map((m) => [m.id, events.name(m.id, m)])),
      countries: Object.fromEntries(s.members.map((m) => [m.id, m.country ?? null])),
      genders: Object.fromEntries(s.members
        .filter((m) => !m.guest && !m.anonymous && (m.gender === 'male' || m.gender === 'female'))
        .map((m) => [m.id, m.gender])),
      creatorCountry: s.creatorCountry ?? null,
      allowedCountries: s.allowedCountries ?? [],
      collections: s.collections ?? [],
      self: s.selfId,
      host: s.hostId,
      players: seats.filter((m) => m.connected).map((m) => m.id),
      seats: seats.map((m) => m.id),
      data: s.state,
      version: s.version,
      online: true,
      connected: s.status === 'connected',
    };
  };
  let joining, leaveReason;
  function cancel() {
    if (!busy || room) return;
    generation++;
    joining?.abort();
  }
  function leave(reason) {
    cancel();
    generation++;
    const old = room;
    for (const unsubscribe of subscriptions) unsubscribe();
    subscriptions = [];
    room = roomClient = null;
    session = crypto.randomUUID();
    leaveReason = reason;
    const departure = old?.leave().catch(() => {});
    if (!signal.aborted) events.leave(reason, old, departure);
  }
  signal.addEventListener('abort', () => leave(), { once: true });
  function bind(joined, active) {
    for (const unsubscribe of subscriptions) unsubscribe();
    roomClient = active;
    room = joined;
    const state = joined.getSnapshot();
    const seat = state.members.find((m) => m.id === state.selfId);
    soloProfile = !!(identity && seat && !seat.guest && !seat.anonymous);
    soloName = seat?.guestName;
    session = crypto.randomUUID();
    let previous = snapshot();
    const relay = (type) => (e) => {
      if (room !== joined || e.from === snapshot().selfId) return;
      if (e.name === 'play') events.message(type, { from: e.from, payload: e.data });
      else if (type === 'signal' && e.name.startsWith('sync.'))
        events.message('sync', { session, from: e.from, name: e.name.slice(5), payload: e.data });
    };
    subscriptions = [
      joined.onEvent(relay('event')),
      joined.onRelease((message) => {
        if (room === joined) events.release(message);
      }),
      joined.onSignal(relay('signal')),
      joined.onRoomDataChange((payload) => {
        if (room === joined) events.message('data', { session, payload });
      }),
      joined.onChat((e) => {
        if (room === joined) events.chat(e);
      }),
      joined.onReaction((e) => {
        if (room === joined) events.reaction(e);
      }),
      joined.subscribe(() => {
        if (room !== joined) return;
        const s = snapshot();
        if (s.status === 'closed') return disconnected(s);
        const old = previous;
        previous = s;
        events.change(s, old);
      }),
    ];
    if (previous.status === 'closed') {
      disconnected(previous);
      return false;
    }
    return true;
  }
  async function verifiedGame(next) {
    if (!Number.isSafeInteger(next.generation) || next.generation < 1 ||
        !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(next.game) || next.game.startsWith('link_'))
      throw new OnvoError('invalid_game');
    const target = next.game === game.game && next.version === game.version
      ? game : await catalog().get(next.game);
    if (target.game !== next.game || target.version !== next.version || !target.online)
      throw new OnvoError('conflict');
    return target;
  }
  async function resumeSeat(id, source, control) {
    if (control.signal.aborted) throw new OnvoError('cancelled');
    await client.ensure();
    const next = await source.rooms.handoff(id);
    if (!next.token) throw new OnvoError('invalid_game');
    const target = await verifiedGame(next);
    const active = createClient({
      endpoint, gameId: next.game, version: next.version, getToken: () => next.token, handoff: true,
    });
    await client.ensure();
    const joined = await active.rooms.resume(id, control);
    if (joined.getSnapshot().generation !== next.generation || identity !== browserSession()) {
      await joined.leave().catch(() => {});
      throw new OnvoError('session_changed');
    }
    return { target, active, joined };
  }
  async function handoff(id, source, control) {
    // The old proof remains valid until a socket accepts the replacement
    // ticket. Retry only recovery, never a host's command to switch games.
    for (let attempt = 0; ; attempt++) {
      try {
        return await resumeSeat(id, source, control);
      } catch (e) {
        const retryable = ['game_changed', 'connection_lost', 'timeout', 'worker_unavailable'].includes(e.code)
          || e.status === 408 || e.status >= 500 || e.name === 'TimeoutError' || e instanceof TypeError;
        if (control.signal.aborted || attempt >= 2 || !retryable) throw e;
        await new Promise((resolve) => setTimeout(resolve, 300 * 2 ** attempt + Math.random() * 200));
      }
    }
  }
  function disconnected(s) {
    if (s.reason !== 'game_changed' || !options.firstParty || options.solo)
      return leave(s.reason || 'closed');
    const attempt = ++generation;
    // Invalidate queued commands and destroy the old sandbox synchronously.
    session = crypto.randomUUID();
    events.switching();
    void handoff(s.id, roomClient, { signal }).then(({ target, active, joined }) => {
      if (attempt !== generation || signal.aborted) return joined.leave().catch(() => {});
      useGame(target);
      if (bind(joined, active)) events.switched(target);
    }).catch(() => {
      if (attempt === generation && !signal.aborted) events.switchFailed();
    });
  }
  async function enter(id, setup, resumeGame = false) {
    if (!online || room || busy || signal.aborted) return;
    const attempt = ++generation;
    busy = true;
    leaveReason = undefined;
    joining = new AbortController();
    events.pending(true);
    let joined, seat;
    try {
      joined = await client(async (active) => {
        seat = active;
        if (id && resumeGame && identity) {
          const next = await handoff(id, active, { signal: joining.signal });
          if (next.target !== game) {
            await next.joined.leave().catch(() => {});
            throw new OnvoError('conflict');
          }
          seat = next.active;
          return next.joined;
        }
        return id
          ? active.rooms.join(id, setup, {
              signal: joining.signal,
              onCapacity() {
                if (attempt === generation) events.waiting('capacity');
              },
              onWaiting() {
                if (attempt === generation) events.waiting();
              },
            })
          : active.rooms.create(setup, {
              signal: joining.signal,
              onQueued({ position }) {
                if (attempt === generation) events.waiting(position);
              },
            });
      });
      if (attempt !== generation) return;
      if (!id && game.player?.room_start === 'solo' && solo !== null) await joined.setState(solo);
      if (attempt !== generation) return;
      if (!bind(joined, seat)) return;
      events.enter(!!id, resumeGame);
    } catch (error) {
      if (attempt === generation) events.error(error);
    } finally {
      if (joined && joined !== room) joined.leave().catch(() => {});
      joining = undefined;
      busy = false;
      if (!signal.aborted) events.pending(false);
    }
  }
  const encoder = new TextEncoder();
  async function command(cmd) {
    if (cmd.session !== session) throw Error('session_changed');
    if (cmd.type === 'storage') {
      await client.ensure();
      if (cmd.session !== session || signal.aborted) throw Error('session_changed');
      const fromGroup =
        cmd.payload?.scope === 'room' &&
        snapshot()?.collections?.some((c) => c.name === cmd.payload.collection && c.write === 'group');
      const currentGroup = () => !fromGroup || cmd.payload.groupScope === snapshot()?.audience?.scope;
      if (!currentGroup()) throw Error('group_changed');
      const result = await documents.command(cmd.payload, room);
      if (cmd.session !== session || signal.aborted || (options.firstParty && identity !== browserSession()))
        throw Error('session_changed');
      if (!currentGroup()) throw Error('group_changed');
      return result;
    }
    if (!['save', 'event'].includes(cmd.type)) throw Error('invalid_command');
    // Admission has begun but there is no room yet. A delayed room command
    // must not write the local solo checkpoint in this window.
    if (!room && busy) throw Error('joining');
    const json = JSON.stringify(cmd.payload);
    if (!json || json.length > 8192 || encoder.encode(json).length > 8192) throw Error('too_large');
    if (cmd.type === 'event') {
      if (!room) throw Error('offline');
      const { data, to } = cmd.payload;
      if (to === '@group' && cmd.payload.groupScope !== snapshot()?.audience?.scope)
        throw Error('group_changed');
      return room.send('play', data, to ? { to } : undefined);
    }
    if (room) {
      const s = snapshot();
      if (s.selfId !== s.hostId) throw Error('host_only');
      return room.setState(cmd.payload, cmd.version);
    }
    if (cmd.version !== version) throw Error('stale_version');
    solo = JSON.parse(json);
    version++;
    try {
      localStorage.setItem(storage, json);
    } catch {}
    events.solo();
  }
  return {
    room: () => room,
    sessionId: () => session,
    snapshot,
    view,
    online,
    guest: options.embedded ? !options.getToken : Boolean(options.firstParty && !identity),
    get storage() { return storage; },
    get storageMode() { return documents.mode; },
    enter,
    leave,
    command,
    benefits: () => client(({ rooms }) => rooms.benefits()),
    games: (query) => catalog().list({ ...query, online: true }),
    switchGame: (id, target, revision) => inRoom((rooms) => rooms.switchGame(id, target, revision)),
    applyPlus: (id) => inRoom((rooms) => rooms.applyPlus(id)),
    async creator() {
      const card = game.creator_profile ? game : await catalog().get(game.game);
      const profile = card.creator_profile;
      if (!profile?.id || card.game !== game.game) throw Error('unavailable');
      return { id: profile.id, own: String(browserAccount()?.id) === String(profile.id) };
    },
    feedback: (...args) => client.feedback(...args),
    reportGame: (...args) => client.reportGame(...args),
    reportCreator: (...args) => client.reportCreator(...args),
    withInstances: fn => client.withInstances(fn),
    billing: client.billing,
    gift: client.gift,
    list: () => client(({ rooms }) => rooms.list()),
    info: (id) => client(({ rooms }) => rooms.info(id)),
    async resolveInviteGame(info) {
      if (!options.firstParty || !info?.game ||
          (info.game === game.game && info.version === game.version)) return;
      const target = await verifiedGame(info);
      if (signal.aborted || room || busy) throw new OnvoError('cancelled');
      useGame(target);
      return target;
    },
    cancel,
    hasSave: () => solo !== null,
    ensure: client.ensure,
    isCurrent: () => !options.firstParty || identity === browserSession(),
    identity: () => client(({ rooms }) => rooms.identity()),
    chooseProfile(visible, name) {
      soloProfile = !!(visible && identity && identity === browserSession());
      soloName = soloProfile ? undefined : name;
      if (!room) events.solo();
    },
    report: (id, body) => inRoom((rooms) => rooms.report(id, body)),
    people: (id) => inRoom((rooms) => rooms.people(id)),
    move(cmd) {
      if (
        room &&
        cmd.session === session &&
        (!cmd.to || (cmd.to === '@group' && cmd.groupScope === snapshot()?.audience?.scope))
      ) {
        if (cmd.type === 'signal') room.signal('play', cmd.payload, cmd.to);
        else if (typeof cmd.name === 'string' && /^[a-zA-Z][a-zA-Z0-9_.:-]{0,58}$/.test(cmd.name))
          room.sync('sync.' + cmd.name, cmd.payload, cmd.to);
      }
    },
  };
}
