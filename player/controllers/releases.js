// Hosted players use exactly one path for public version changes. In a room
// the authenticated socket is authoritative. Elsewhere use a sparse SSE feed.
export function gameReleases({ options, $, t, signal }) {
  const { game } = options;
  const enabled = options.firstParty && !options.solo && game.version && !game.game.startsWith('link_');
  let stream,
    countdown,
    wake,
    joined = false,
    dismissed,
    scheduled = false,
    ready = false;
  const reload = () => location.replace('/games/' + encodeURIComponent(game.game) + '/play');
  function stopCountdown() {
    clearTimeout(countdown);
    $('releaseNotice').hidden = true;
  }
  function stop() {
    clearTimeout(wake);
    stream?.close();
    stream = undefined;
  }
  function watch() {
    stop();
    if (!enabled || !ready || joined || signal.aborted || scheduled || document.hidden || !window.EventSource)
      return;
    // Do not open an idle feed during immediate room admission.
    wake = setTimeout(() => {
      stream = new EventSource('/v3/games/' + encodeURIComponent(game.game) + '/updates');
      stream.onmessage = (event) => {
        if (event.target !== stream) return;
        try {
          notice(JSON.parse(event.data));
        } catch {}
      };
      stream.onerror = () => {
        if (stream?.readyState === EventSource.CLOSED) {
          stop();
          wake = setTimeout(watch, 30000 + Math.random() * 30000);
        }
      };
    }, 1200);
  }
  function notice({ version, reloadAt }) {
    if (!enabled || !Number.isSafeInteger(version) || version === game.version || scheduled || signal.aborted)
      return;
    if (reloadAt !== null && !Number.isSafeInteger(reloadAt)) return;
    if (!reloadAt && dismissed === version) return;
    stopCountdown();
    $('releaseNotice').hidden = false;
    $('later').hidden = reloadAt !== null;
    if (!reloadAt) {
      $('releaseMessage').textContent = t('New version available') + ' · v' + version;
      $('later').onclick = () => {
        dismissed = version;
        stopCountdown();
      };
      return;
    }
    scheduled = true;
    stop();
    const until = performance.now() + Math.min(15000, Math.max(0, reloadAt - Date.now()));
    function tick() {
      const seconds = Math.ceil((until - performance.now()) / 1000);
      if (seconds <= 0) return reload();
      $('releaseMessage').textContent =
        t('The game will restart in') +
        ' ' +
        seconds +
        's' +
        (joined ? ' · ' + t('Rejoin from the lobby.') : '');
      countdown = setTimeout(tick, 500);
    }
    tick();
  }
  $('reloadGame').onclick = reload;
  document.addEventListener('visibilitychange', watch, { signal });
  window.addEventListener('pagehide', stop, { signal });
  window.addEventListener('pageshow', watch, { signal });
  signal.addEventListener(
    'abort',
    () => {
      stop();
      stopCountdown();
    },
    { once: true },
  );
  return {
    notice,
    ready() {
      ready = true;
      watch();
    },
    room(active) {
      joined = active;
      watch();
    },
  };
}
