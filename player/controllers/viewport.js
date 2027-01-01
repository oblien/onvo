import { icon, label } from '../components/icons.js';

export function observeViewport({ root, frame, $, options, send, t, toast, close, signal }) {
  const settings = options.game.player || {};
  const layout = settings.layout || 'immersive';
  const compact = () => root.classList.contains('collapsed');
  const fullscreen = () => Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  const active = () => fullscreen() || root.classList.contains('focus-mode');
  const bar = $('bar'),
    screen = document.documentElement;
  let previous = '',
    scheduled = 0,
    ready = false,
    warned = false,
    wasCompact = false;
  root.dataset.layout = layout;
  // Every game and every room starts with its controls open. Only the player folds them.
  root.classList.remove('collapsed', 'focus-mode');
  function measure() {
    scheduled = 0;
    if (!ready || signal.aborted) return;
    const rect = frame.getBoundingClientRect(),
      chrome = bar.getBoundingClientRect(),
      safe = $('safe').getBoundingClientRect();
    const insets = {
      // All layouts draw behind the controls. The inset protects game HUD buttons.
      top: Math.max(0, Math.ceil(Math.max(safe.top, chrome.bottom + 8) - rect.top)),
      bottom: Math.max(0, Math.ceil(rect.bottom - safe.bottom)),
      left: Math.max(0, Math.ceil(safe.left - rect.left)),
      right: Math.max(0, Math.ceil(rect.right - safe.right)),
    };
    const payload = {
      width: frame.clientWidth,
      height: frame.clientHeight,
      insets,
      layout,
      fullscreen: fullscreen(),
      collapsed: compact(),
    };
    const key = JSON.stringify(payload);
    if (previous !== key) {
      previous = key;
      send('viewport', { payload });
    }
    const desired = settings.orientation;
    if (
      !warned &&
      desired &&
      desired !== 'any' &&
      matchMedia('(pointer:coarse)').matches &&
      (payload.width > payload.height ? 'landscape' : 'portrait') !== desired
    ) {
      warned = true;
      toast(t(desired === 'portrait' ? 'Best played in portrait.' : 'Best played in landscape.'));
    }
  }
  function schedule() {
    if (!scheduled) scheduled = requestAnimationFrame(measure);
  }
  const observer = new ResizeObserver(schedule);
  for (const node of [frame, bar, $('safe')]) observer.observe(node);
  function visual() {
    const view = window.visualViewport;
    root.dataset.short = String((view?.height || innerHeight) < 510);
    // Beside the game where there is room, otherwise a sheet in front of it. A phone stays a phone
    // while its keyboard is open.
    root.dataset.sheet = String(innerWidth < 700 && (innerHeight >= 510 || innerWidth < 480));
    root.style.setProperty('--visible-height', (view?.height || innerHeight) + 'px');
    root.style.setProperty('--visible-top', (view?.offsetTop || 0) + 'px');
    schedule();
  }
  for (const event of ['resize', 'scroll'])
    window.visualViewport?.addEventListener(event, visual, { signal });
  window.addEventListener('resize', visual, { signal });
  visual();
  // An iPhone has no full screen for a page. Folding the controls away is the same there.
  root.classList.toggle('no-fullscreen', !(document.fullscreenEnabled || document.webkitFullscreenEnabled));
  function controls() {
    if (fullscreen()) root.classList.remove('focus-mode');
    for (const [id, secondary, name, glyph] of [
      [
        'fullscreen',
        'full',
        fullscreen() ? 'Exit full screen' : active() ? 'Exit focus mode' : 'Full screen',
        active() ? 'exit' : 'expand',
      ],
      [
        'collapse',
        'shrink',
        compact() ? 'Expand controls' : 'Minimize controls',
      ],
    ]) {
      $(id).title = t(name);
      label($(secondary), t(name));
      $(id).setAttribute('aria-label', t(name));
      $(id).setAttribute('aria-pressed', String(id === 'collapse' ? compact() : active()));
      if (glyph) for (const button of [$(id), $(secondary)]) icon(button.querySelector('i'), glyph);
    }
    schedule();
  }
  $('collapse').onclick = $('shrink').onclick = () => {
    if (!$('panel').hidden) close();
    root.classList.toggle('collapsed');
    controls();
    frame.focus({ preventScroll: true });
  };
  $('orb').onclick = () => {
    root.classList.remove('collapsed', 'focus-mode');
    controls();
    frame.focus({ preventScroll: true });
  };
  $('fullscreen').onclick = $('full').onclick = async () => {
    if (!$('panel').hidden) close();
    const leaving = fullscreen();
    try {
      if (leaving) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else if (active()) {
        root.classList.remove('focus-mode');
        root.classList.toggle('collapsed', wasCompact);
      } else if (document.fullscreenEnabled && screen.requestFullscreen)
        await screen.requestFullscreen({ navigationUI: 'hide' });
      else if (document.webkitFullscreenEnabled && screen.webkitRequestFullscreen)
        await screen.webkitRequestFullscreen();
      else throw Error('unsupported');
    } catch {
      if (leaving) toast(t('Use your browser’s full screen control to exit.'));
      else {
        wasCompact = compact();
        root.classList.add('focus-mode', 'collapsed');
        toast(t('Focus mode · Your browser keeps its toolbar visible.'));
      }
    }
    if (!signal.aborted) {
      controls();
      frame.focus({ preventScroll: true });
    }
  };
  for (const event of ['fullscreenchange', 'webkitfullscreenchange'])
    document.addEventListener(event, controls, { signal });
  signal.addEventListener(
    'abort',
    () => {
      observer.disconnect();
      cancelAnimationFrame(scheduled);
    },
    { once: true },
  );
  controls();
  return () => {
    ready = true;
    schedule();
  };
}
