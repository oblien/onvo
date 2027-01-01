import { launchScreen } from './index.js';
import { launchStage } from './stage.js';

const frame = ':host{display:block;position:relative;overflow:hidden}:host #loading.onvoLaunch{position:absolute;' +
  'inset:0 auto auto 0;width:var(--wide);height:var(--high);transform:scale(var(--small));transform-origin:0 0}';
const frozen = ':host #loading *,:host #loading *::after{animation-play-state:paused!important;animation-delay:-3s!important;' +
  'transition:none!important}';

/**
 * Shows a loading screen in a box of any size, for the place where a creator picks one.
 * It is as large as on a real screen and drawn smaller. It loads again and again, or stands still at `at`.
 */
export function launchPreview(host, game, { locale = 'en', logo, at } = {}) {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  let stage, timer, value = 0;
  const size = new ResizeObserver(([{ contentRect: { width, height } }]) => {
    if (!width || !height) return;
    const wide = width > height ? 1200 : 390;
    host.style.setProperty('--wide', wide + 'px');
    host.style.setProperty('--high', Math.round((wide * height) / width) + 'px');
    host.style.setProperty('--small', width / wide);
  });
  size.observe(host);
  function start() {
    stage?.close();
    clearTimeout(timer);
    const { scene, page } = game.player?.loading ?? {};
    root.innerHTML = '<style>' + frame + (at === undefined ? '' : frozen) + '</style>' + launchScreen(game, locale, true, logo);
    const loading = root.querySelector('#loading');
    if (at !== undefined) {
      loading.classList.remove('waiting');
      loading.style.setProperty('--load', at);
      for (const image of loading.querySelectorAll('img[data-src]')) image.src = image.dataset.src;
      return;
    }
    stage = launchStage(loading, { page: scene === 'custom' && page?.html ? page : undefined });
    value = 0;
    timer = setTimeout(tick, 900);
  }
  function tick() {
    const ar = locale === 'ar';
    const status = root.querySelector('#status'), percent = root.querySelector('#loadPercent');
    if (value >= 1) {
      stage.starting();
      status.textContent = ar ? 'جارٍ تشغيل اللعبة…' : 'Starting game…';
      percent.textContent = '';
      timer = setTimeout(start, 2200);
      return;
    }
    value = Math.min(1, value + 0.05 + Math.random() * 0.1);
    stage.progress(value);
    status.textContent = ar ? 'جارٍ تنزيل اللعبة…' : 'Downloading game…';
    percent.textContent = Math.round(value * 100) + '%';
    timer = setTimeout(tick, 330);
  }
  start();
  return {
    destroy() {
      stage?.close();
      size.disconnect();
      clearTimeout(timer);
      root.replaceChildren();
    },
  };
}
