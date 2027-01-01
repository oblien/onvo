import { reportMilestones } from './milestones.js';
import { performanceSample } from './performance.js';

// Runs in the ONVO host. The game frame sees placement metadata only.
// All reporting is best effort and independent of joining, saving and playing.
let ephemeralVisitor;
// Shared storage names with apps/web/lib/guest-measurement.ts. A previous
// opt-out still applies when the host uses the legacy reporting format.
const guestChoice = 'onvo:activity:guest-disabled';
let guestGeneration = 0;
function guestAllowed() {
  try { return localStorage.getItem(guestChoice) !== '1'; } catch { return false; }
}
function visitor() {
  const key = 'onvo:activity:guest';
  try {
    let value = localStorage.getItem(key);
    if (!uuid.test(value)) {
      value = crypto.randomUUID();
      localStorage.setItem(key, value);
    }
    return value;
  } catch {
    return ephemeralVisitor ??= crypto.randomUUID();
  }
}

const sources = new Set(['room', 'timeline', 'story', 'dm', 'profile', 'store', 'direct', 'external', 'unknown', 'recommended']);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function origin(game, v2) {
  if (/^link_[a-f0-9]{40}$/.test(game)) return { source: 'link' };
  if (location.pathname.includes('/rooms/')) return { source: 'room' };
  const unknown = v2 ? 'unknown' : 'direct';
  try {
    const row = JSON.parse(sessionStorage.getItem('onvo:game:source') || 'null');
    const age = Date.now() - row?.at;
    if (row?.game === game && Number.isSafeInteger(row.at) && age >= 0 && age < 15 * 60000) {
      if (!v2 && row.source === 'recommended') return { source: 'store' };
      const source = sources.has(row.source) && (v2 || row.source !== 'unknown') ? row.source : unknown;
      return { source, ...(v2 && uuid.test(row.journey) && { journey: row.journey }) };
    }
    if (document.referrer)
      return { source: new URL(document.referrer).origin === location.origin ? (v2 ? 'unknown' : 'store') : 'external' };
  } catch {
    return { source: unknown };
  }
  return { source: 'direct' };
}

const hasAccountAlias = () => /(?:^|;\s*)onvo_vuse=[^;]+/.test(document.cookie);

async function submit(path, data, session, consent, retry = true) {
  if (!consent.allowed()) throw Error('reporting_disabled');
  const token = session && document.cookie.match(/(?:^|;\s*)onvo_access=([^;]+)/)?.[1];
  // A refresh or a sign-out can race a retry or the final cancel. Never
  // switch the actor of a play observation or fall back to a guest UUID.
  if (session && (!session.isCurrent() || (session.guest ? hasAccountAlias() : !token)))
    throw Error('session_changed');
  const timeout = () => consent.signal && AbortSignal.any
    ? AbortSignal.any([consent.signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000);
  const response = await fetch('/v3/' + path, {
    method: data ? 'POST' : 'GET',
    keepalive: !!data,
    redirect: 'error',
    cache: 'no-store',
    signal: timeout(),
    headers: {
      ...(data && { 'content-type': 'application/json' }),
      ...(token && { authorization: 'Bearer ' + decodeURIComponent(token) }),
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!consent.allowed()) throw Error('reporting_disabled');
  if (response.status === 401 && token && retry) {
    const next = await fetch('/api/auth/refresh', {
      method: 'POST',
      redirect: 'error',
      signal: timeout(),
    });
    if (next.ok) return submit(path, data, session, consent, false);
  }
  if (!response.ok) throw Object.assign(Error('unavailable'), { status: response.status });
  const result = await response.json();
  if (!consent.allowed()) throw Error('reporting_disabled');
  return result.data;
}

function prompt(root, offer, href, ar, visit) {
  if (root.querySelector('dialog[open]')) return;
  const url = new URL(href);
  if (url.protocol !== 'https:' || url.password || url.username) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'sponsor-confirm';
  const create = (tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.dir = 'auto';
    dialog.append(node);
    return node;
  };
  create('small', ar ? 'برعاية' : 'Sponsored by');
  create('strong', offer.brand);
  create('p', url.hostname);
  const cancel = create('button', ar ? 'إلغاء' : 'Cancel');
  cancel.onclick = () => dialog.close();
  const link = create('a', offer.cta);
  link.href = url.href;
  link.rel = 'noopener noreferrer';
  link.target = '_blank';
  link.onclick = () => {
    visit();
    dialog.close();
  };
  root.append(dialog);
  dialog.showModal();
  const timer = setTimeout(() => dialog.close(), 20000);
  dialog.onclose = () => {
    clearTimeout(timer);
    dialog.remove();
  };
}

export function gameActivity({ options, frame, session, signal, root }, play) {
  const game = options.game;
  if (!options.firstParty || options.solo || !game.version || play.paused) return;
  if (session.guest) {
    play.guestGeneration ??= guestGeneration;
    if (hasAccountAlias() || !guestAllowed() || play.guestGeneration !== guestGeneration) return;
  }
  const preview = new URLSearchParams(location.hash.slice(1)).get('sponsor-preview');
  const v2 = options.activityV2 === true;
  const data = {
    session: play.id, ...origin(game.game, v2), ...(session.guest && { guest: visitor() }), version: game.version,
    ...(v2 && { platform: 'web' }),
  };
  const endpoint = 'games/' + encodeURIComponent(game.game) + '/activity';
  const stop = session.guest ? new AbortController() : undefined;
  // A room may come back to this game before its closing request returns.
  // Keep the final flush alive, but never let an earlier mount replace a newer lease.
  const mount = play.mount = Symbol();
  const ownsPlay = () => play.mount === mount && !play.paused && !stop?.signal.aborted && session.isCurrent();
  const isCurrent = () => !signal.aborted && ownsPlay();
  let frozen = false;
  const interactive = () => !frozen && !document.hidden && !frame.inert && document.hasFocus()
    && !root?.querySelector('dialog[open]');
  const valid = () => isCurrent() && interactive();
  const beginning = performance.now();
  const timing = v2 && options.performanceEnabled === true && !preview && !play.sampled
    ? performanceSample(beginning) : undefined;
  let endSample, timer, covers;
  const loadMs = () => Math.min(600000, Math.max(0, Math.round(performance.now() - beginning)));
  const seen = new Set();
  let lease = play.lease, offers = [], refresh, expires = 0, retryAt = 0, interval = 20;
  let start, connection, failed = false, busy = false, finalPending = false;
  let last = beginning, input = last, foreground = false;
  function stopClock() {
    foreground = false;
    clearInterval(timer);
    covers?.disconnect();
    endSample?.();
    endSample = undefined;
  }
  function pause() {
    play.paused = true;
    stopClock();
    connection = lease = play.lease = play.pendingSeconds = undefined;
    offers = [];
    expires = Infinity;
  }
  function revoke() {
    if (!stop || stop.signal.aborted) return;
    stop.abort();
    pause();
    // A room may later rotate back to another game in this document.
    // Its suspended play belongs to the old guest as well.
    guestGeneration++;
    ephemeralVisitor = undefined;
    try { sessionStorage.removeItem('onvo:game:source'); } catch {}
  }
  if (stop) {
    // Re-enabling applies to new launches only. Never replay a previous
    // lease or time accumulated while a guest had reporting turned off.
    window.addEventListener('storage', (event) => {
      if (event.key === guestChoice && event.newValue === '1') revoke();
    }, { signal });
  }
  const consent = {
    signal: stop?.signal,
    allowed() {
      if (play.paused || play.mount !== mount) return false;
      if (!stop) return true;
      if (!stop.signal.aborted && !guestAllowed()) revoke();
      return !stop.signal.aborted;
    },
  };
  const request = (path, body, account) => submit(path, body, account, consent);
  const send = (payload) => request(endpoint, payload, session).catch(() => {});

  // Begin before the descriptor/archive request. A closing tab with no known
  // result is an unknown outcome. Only an explicit host abort is a cancellation.
  if (v2 && !preview && !play.lease) {
    void send({ ...data, kind: 'game.attempt' });
    signal.addEventListener('abort', () => {
      if (!start && !failed) void send({ ...data, kind: 'game.cancel' });
    }, { once: true });
  }
  async function connect() {
    if (preview) {
      if (!/^[a-f0-9-]{36}$/.test(preview)) return;
      const params = new URLSearchParams({ game: game.game, version: String(game.version) });
      const item = await request('campaigns/' + preview + '/preview?' + params, null, session);
      offers = [item];
    } else {
      const result = lease && play.lease
        ? await request(endpoint + '/renew', { lease, guest: data.guest }, session)
        : await request(endpoint, start, session);
      if (!ownsPlay()) return;
      if (!result.lease || result.paused) return pause();
      lease = result.lease;
      offers = result.placements ?? [];
      interval = v2 && result.pulseSeconds === 60 ? 60 : 20;
      if (interval === 60 && !Number.isSafeInteger(result.acknowledgedSeconds)) return pause();
      if (Number.isSafeInteger(result.acknowledgedSeconds)) {
        play.lease = lease;
        play.acknowledged = Math.max(play.acknowledged, result.acknowledgedSeconds);
      }
      if (timing && result.samplePerformance === true && !play.sampled && !failed && valid()) {
        play.sampled = true;
        const key = lease;
        endSample = timing.observe(start.loadMs, sample => {
          void request('games/activity/performance', { lease: key, ...sample }).catch(() => {});
        });
        if (endSample) signal.addEventListener('abort', endSample, { once: true });
      }
    }
    expires = Date.now() + 9 * 60000;
  }
  async function ensure() {
    if (!start || !ownsPlay() || Date.now() < expires || performance.now() < retryAt) return;
    if (!refresh)
      refresh = connect()
        .catch((error) => {
          if (!ownsPlay()) return;
          if ([400, 403, 404, 409, 422].includes(error.status)) return pause();
          offers = [];
          retryAt = performance.now() + 30000;
        })
        .finally(() => {
          refresh = undefined;
        });
    await refresh;
  }

  const total = () => Math.floor(play.elapsed / 1000);
  async function pulse(final = false) {
    if (preview || !start || total() <= play.acknowledged || !ownsPlay()) return;
    if (busy) {
      finalPending ||= final;
      return;
    }
    if (!final && performance.now() < retryAt) return;
    busy = true;
    const multiplayer = !!session.room();
    try {
      if (!lease || Date.now() >= expires) await ensure();
      if (!lease || Date.now() >= expires || !ownsPlay()) return;
      const totalSeconds = total();
      const seconds = play.pendingSeconds ?? Math.min(30, totalSeconds - play.acknowledged);
      if (seconds < 1) return;
      if (interval === 20) play.pendingSeconds = seconds;
      const result = await request('games/activity/active', {
        lease, multiplayer, ...(interval === 60 ? { totalSeconds } : { seconds }),
      });
      // Keep fractional time, any server-capped remainder, and all time
      // accumulated in flight. A failed POST leaves the same snapshot due.
      if (!ownsPlay()) return;
      if (result.paused || !result.lease || (interval === 60 && !Number.isSafeInteger(result.acknowledgedSeconds)))
        return pause();
      lease = result.lease;
      play.pendingSeconds = undefined;
      if (Number.isSafeInteger(result.acknowledgedSeconds)) {
        play.acknowledged = Math.max(play.acknowledged, result.acknowledgedSeconds);
        play.lease = lease;
      } else if (interval === 20) play.acknowledged += seconds;
      // A long outage can leave a backlog above the server cap. Never
      // turn it into a per-second retry loop.
      retryAt = total() - play.acknowledged >= interval ? performance.now() + interval * 1000 : 0;
    } catch (error) {
      if (error.status === 401) expires = 0;
      retryAt = performance.now() + 10000;
    } finally {
      busy = false;
      if (finalPending) {
        finalPending = false;
        void pulse(true);
      }
    }
  }
  function sample() {
    const now = performance.now();
    const deadline = input + 90000;
    const active = foreground && last < deadline;
    // Close the previous interval before processing a visibility or input
    // transition. Cap timer jitter and discard stalls over five seconds
    // entirely, as on mobile where a suspend can hide the last transition.
    if (active && now - last <= 5000)
      play.elapsed += Math.max(0, Math.min(1500, now - last, deadline - last));
    foreground = interactive();
    if (!foreground && endSample) {
      endSample();
      endSample = undefined;
    }
    last = now;
    return active && (!foreground || now >= deadline);
  }
  function tick() {
    if (!isCurrent() || failed) {
      foreground = false;
      return;
    }
    const suspended = sample();
    if (foreground && !lease && last < input + 90000) void ensure();
    // Deliver the short tail once at the idle edge, even if the player
    // leaves this tab open and never produces another interval.
    if (suspended || total() - play.acknowledged >= interval) void pulse(suspended);
  }
  function flush() {
    if (!start || preview || !isCurrent()) return;
    endSample?.();
    endSample = undefined;
    sample();
    void pulse(true);
  }
  function joined(id) {
    if (preview || !isCurrent()) return;
    if (!start) {
      connection = id;
      return;
    }
    void ensure().then(() =>
      lease && isCurrent() ? request('games/activity/joined', { lease, connection: id }) : undefined,
    ).catch(() => {});
  }
  const sponsor = (id, action) => request('games/activity/sponsor', { id, lease, action });
  return {
    flush,
    timing,
    milestone: v2 && options.milestones === true && !preview
      ? reportMilestones(play, () => start && !failed && valid(), async (kind, milestone) => {
          await ensure();
          if (lease && Date.now() < expires && !failed && valid())
            await request('games/activity/milestone', { lease, kind, milestone });
        })
      : undefined,
    ready() {
      if (start || failed || !isCurrent()) return;
      start = {
        ...data, kind: 'game.start', ...(v2 && { loadMs: loadMs() }),
        ...(session.room() ? { multiplayer: true } : {}),
      };
      input = last = performance.now();
      foreground = valid();
      void ensure();
      if (connection) joined(connection);
      if (preview) return;
      timer = setInterval(tick, 1000);
      if (root) {
        covers = new MutationObserver(tick);
        covers.observe(root, { subtree: true, attributeFilter: ['inert', 'open'] });
      }
      signal.addEventListener('abort', stopClock, { once: true });
      document.addEventListener('visibilitychange', tick, { signal });
      window.addEventListener('blur', tick, { signal });
      window.addEventListener('focus', tick, { signal });
      window.addEventListener('pagehide', () => {
        frozen = true;
        flush();
      }, { signal });
      window.addEventListener('pageshow', () => {
        if (!frozen) return;
        frozen = false;
        tick();
      }, { signal });
    },
    joined,
    failed(failure = 'unknown') {
      if (preview || failed || !isCurrent()) return;
      failed = true;
      flush();
      stopClock();
      void send({ ...data, kind: 'game.error', ...(v2 && { failure, loadMs: loadMs() }) });
    },
    input(ageMs = 0) {
      if (!start || failed || !valid() || !Number.isFinite(ageMs) || ageMs < 0 || ageMs > 10000) return;
      if (sample()) void pulse(true);
      input = Math.max(input, last - ageMs);
    },
    async placement(cmd) {
      const { action, id } = cmd.payload ?? {};
      if (!start || !isCurrent() || cmd.session !== session.sessionId()) return [];
      if (
        action === 'open' &&
        (!valid() || document.activeElement !== frame || !navigator.userActivation?.isActive)
      )
        return false;
      await ensure();
      if (!isCurrent()) return [];
      if (action === 'list')
        return offers.map(({ id, brand, placement, cta, image }) => ({ id, brand, placement, cta, image }));
      const offer = offers.find((item) => item.id === id);
      if (!offer || !valid()) return false;
      if (action === 'visible') {
        if (!seen.has(id) && !preview) await sponsor(id, 'impression');
        seen.add(id);
        return true;
      }
      if (action !== 'open' || !seen.has(id)) return false;
      const { url } = preview ? offer : await sponsor(id, 'interaction');
      if (!valid() || !url) return false;
      prompt(root, offer, url, options.locale === 'ar', () => {
        if (!preview && isCurrent()) void sponsor(id, 'visit').catch(() => {});
      });
      return true;
    },
  };
}
