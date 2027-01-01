import { run } from '../bridge.js';
import { archiveDocument } from '../html.js';
import { extractArchive, gameLimit } from '../../src/archive.js';
import { descriptorLimit } from '../../src/limits.js';

// A progressing download may be large. Bound the time without a byte, including
// the wait for headers. Older mobile browsers lack AbortSignal.any.
async function download(url, signal, timeout, read, anonymous = true) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal.aborted) throw signal.reason || Error('cancelled');
  signal.addEventListener('abort', cancel, { once: true });
  let timer;
  const reset = () => {
    clearTimeout(timer);
    timer = setTimeout(cancel, timeout);
  };
  reset();
  try {
    const r = await fetch(url, {
      signal: controller.signal, credentials: anonymous ? 'omit' : 'same-origin',
      referrerPolicy: 'no-referrer', redirect: 'error',
    });
    return await read(r, reset);
  } catch (e) {
    if (controller.signal.aborted && !signal.aborted) throw Error('download_timeout');
    throw e;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

export async function fetchArchive(pack, signal, localPreview = false, progress = () => {}) {
  const url = new URL(pack.url);
  const local = localPreview && url.origin === location.origin && url.protocol === 'http:' &&
    ['127.0.0.1', 'localhost'].includes(url.hostname);
  const cdn = url.protocol === 'https:' && (url.host === 'cdn.onvo.me' ||
    url.host === 'cdn.oblien.com' || url.host.endsWith('.cdn.oblien.com'));
  if ((!local && !cdn) || url.username || url.password || !Number.isSafeInteger(pack.size) ||
      pack.size <= 0 || pack.size > gameLimit + 1024) throw Error('invalid_source');
  progress(0);
  const blob = await download(url, signal, 30000, async (r, reset) => {
    if (!r.ok || !r.body || Number(r.headers.get('content-length')) > pack.size) {
      await r.body?.cancel();
      throw Error('wrong_release');
    }
    let bytes = 0, percent = 0;
    const body = r.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        if ((bytes += chunk.byteLength) > pack.size) throw Error('wrong_release');
        if (chunk.byteLength) reset();
        const next = Math.floor(bytes * 100 / pack.size);
        if (next !== percent) {
          percent = next;
          progress(percent);
        }
        controller.enqueue(chunk);
      },
    }));
    return new Response(body).blob();
  });
  if (blob.size !== pack.size) throw Error('wrong_release');
  progress('Verifying game…', blob.size);
  return extractArchive(pack, blob);
}

// Game archives expose one inert file relative to the published HTTPS base.
// The parent never evaluates these bytes or sends credentials to that host.
export function gameSourceUrl(base, sha256) {
  const url = new URL(base);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^[a-f0-9]{64}$/.test(sha256)
  )
    throw Error('invalid_source');
  url.pathname = url.pathname.replace(/\/?$/, '/game.json');
  url.searchParams.set('digest', sha256);
  return url.href;
}

async function verifiedSource(r, expected) {
  // The maximum size of the JSON descriptor. Files travel directly from the CDN.
  const limit = descriptorLimit;
  if (!r.ok || !r.body || Number(r.headers.get('content-length')) > limit) {
    await r.body?.cancel();
    throw Error('missing');
  }
  const reader = r.body.getReader(),
    chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw Error('too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = await new Blob(chunks).arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  if (Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('') !== expected)
    throw Error('wrong_release');
  return new TextDecoder().decode(bytes);
}

export async function fetchGameSource(game, signal) {
  const digest = game.sha256 ? '?digest=' + encodeURIComponent(game.sha256) : '';
  if (game.page_url && game.sha256) {
    try {
      return await download(gameSourceUrl(game.page_url, game.sha256), signal, 15000,
        (r) => verifiedSource(r, game.sha256));
    } catch {
      if (signal.aborted) throw signal.reason || Error('cancelled');
    }
    // Propagation or an outage can leave a stale Page. The first-party route
    // returns only the same reviewed digest, or fails closed on a newer build.
  }
  if (!game.sha256) throw Error('missing');
  return download('/game/' + encodeURIComponent(game.game) + '/game.json' + digest,
    signal, 15000, (r) => verifiedSource(r, game.sha256), false);
}

export function connectGame({
  activity,
  instance,
  frame,
  signal,
  options,
  session,
  onMount,
  onProgress,
  onReady,
  onFailure,
  onRoom,
  onProfile,
  onPositions,
}) {
  const { port1, port2 } = new MessageChannel();
  const send = (type, data = {}) => {
    if (!signal.aborted) port1.postMessage({ type, ...data });
  };
  const sync = () => send('view', {
    instance: instance?.context(), payload: session.view(), storageMode: session.storageMode, ...(activity?.milestone && { milestones: true }),
  });
  let ready = false,
    limit = 0,
    signals = 4,
    signalAt = 0,
    lastMix = -Infinity;
  const timer = setInterval(() => {
    limit = 0;
  }, 1000);
  signal.addEventListener(
    'abort',
    () => {
      clearInterval(timer);
      frame.onload = null;
      port1.close();
      port2.close();
      frame.remove();
    },
    { once: true },
  );
  port1.onmessage = async ({ data: cmd }) => {
    if (signal.aborted) return;
    if (cmd?.type === 'ready' && !ready) {
      ready = true;
      onReady(cmd.hasLook === true, Array.isArray(cmd.graphics) ? cmd.graphics.slice(0, 8) : []);
      return;
    }
    if (cmd?.type === 'failure' && !ready) return onFailure('Game failed to start. Try reloading.');
    if (!ready) return;
    if (cmd?.type === 'input') {
      if (!frame.inert && document.activeElement === frame) activity?.input(cmd.ageMs);
      return;
    }
    if (cmd?.type === 'milestone') {
      if (cmd.session === session.sessionId()) activity?.milestone?.(cmd.kind, cmd.milestone);
      return;
    }
    if (cmd?.type === 'room' || cmd?.type === 'chat' || cmd?.type === 'profile') {
      // Only offer the shared UI. The player still chooses whether to join or create a room.
      if (
        session.online &&
        !frame.inert &&
        navigator.userActivation?.isActive &&
        document.activeElement === frame &&
        cmd.session === session.sessionId()
      )
        cmd.type === 'profile' ? onProfile(cmd.seat) : onRoom(cmd.type);
      return;
    }
    if (cmd?.type === 'positions') {
      const now = performance.now();
      if (now - lastMix >= 80 && cmd.session === session.sessionId()) {
        lastMix = now;
        onPositions(cmd.positions);
      }
      return;
    }
    if (cmd?.type === 'signal' || cmd?.type === 'sync') {
      // Smooth a renderer's burst across the second, avoiding lost
      // movement once the first 30 render frames have arrived.
      const now = performance.now();
      signals = Math.min(4, signals + (now - signalAt) * 0.03);
      signalAt = now;
      if (signals < 1) return;
      signals--;
      try {
        session.move(cmd);
      } catch {}
      return;
    }
    if (!Number.isSafeInteger(cmd?.id)) return;
    if (++limit > 48) return send('ack', { id: cmd.id, error: 'rate_limit' });
    try {
      if (cmd.type === 'instance') {
        if (!instance || cmd.session !== session.sessionId()) throw Error('unavailable');
        const gesture = !frame.inert && navigator.userActivation?.isActive && document.activeElement === frame;
        const result = await instance.run(cmd.payload, gesture);
        return send('ack', { id: cmd.id, result });
      }
      const result = cmd.type==='placement'
        ? (activity ? await activity.placement(cmd) : cmd.payload?.action==='list'?[]:false)
        : await session.command(cmd);
      send('ack', { id: cmd.id, result });
    } catch (e) {
      send('ack', { id: cmd.id, error: e.code || e.message });
    }
  };
  async function start() {
    const { game, archive } = options;
    // A standalone game may supply its own local script. Hosted builds always
    // use a checked archive, including previews and unlisted games.
    let source = options.firstParty ? undefined : options.bundle;
    let files;
    if (source === undefined) {
      const pack = archive ?? JSON.parse(await fetchGameSource(game, signal));
      files = await fetchArchive(pack, signal, options.solo && !options.firstParty, onProgress);
      if (files[0].path === 'game.js') {
        source = await files[0].data.text();
        files = undefined;
      }
    }
    if (signal.aborted) return;
    onMount?.();
    // Creator code is only evaluated in the sandbox. Never give it account,
    // microphone, direct browser storage or same-origin capabilities.
    const init = () => {
      if (signal.aborted) return;
      frame.onload = () => onFailure('The game stopped. Reload to play again.');
      frame.contentWindow.postMessage('onvo:init', '*', [port2]);
      sync();
    };
    if (files) {
      frame.onload = () => {
        frame.onload = init;
        frame.contentWindow.postMessage({ type: 'onvo:files', files }, '*');
      };
      frame.srcdoc = archiveDocument(run);
      return;
    }
    frame.onload = init;
    const key = crypto.randomUUID();
    const js = source + '\n;(' + run.toString() + ')(OnvoGame.mount);';
    frame.srcdoc =
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-' +
      key +
      "'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'\">" +
      '<body style="margin:0;overflow:hidden"><script nonce="' +
      key +
      '">' +
      js.replace(/<\/script/gi, '<\\/script') +
      '<' +
      '/script>';
  }
  start().catch((e) => {
    if (!signal.aborted) onFailure(e.message === 'download_timeout'
      ? 'Download stalled. Check your connection and try again.'
      : 'Game unavailable. Please reload.');
  });
  return { send, sync };
}
