import { scenes } from './scenes.js';
import { launchPage } from './page.js';

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Nobody waits for pictures on a slow or expensive connection. */
const hurried = () => {
  const { saveData, effectiveType = '4g' } = navigator.connection ?? {};
  return saveData || effectiveType !== '4g';
};

/** Moves a screen to another place in the document. Its animations go on instead of starting again. */
export function carry(node, move) {
  const running = node.getAnimations?.({ subtree: true })
    .map((a) => [a.effect.target, a.effect.pseudoElement, a.animationName, a.currentTime]) ?? [];
  move();
  for (const animation of node.getAnimations?.({ subtree: true }) ?? []) {
    const { target, pseudoElement } = animation.effect;
    const before = running.find((a) => a[0] === target && a[1] === pseudoElement && a[2] === animation.animationName);
    if (before) animation.currentTime = before[3];
  }
}

/**
 * Drives one loading screen: how far the download is, the pictures that move on, and the moment
 * in which the game comes out of it. Everything stops and goes away when the game is there.
 */
export function launchStage(loading, { page, load, say } = {}) {
  const scene = scenes[loading.dataset.scene];
  const life = new AbortController();
  const { signal } = life;
  const own = page && launchPage(loading, page, { load, signal });
  const places = [...loading.querySelectorAll('.launchScene [style*="--at"]')];
  let timer, more;

  function step() {
    const { from, to } = scene.steps;
    for (const place of places) {
      const at = Number(place.style.getPropertyValue('--at')) - 1;
      if (at >= to) {
        place.style.setProperty('--at', at);
        continue;
      }
      // Whoever left on one side comes back on the other one, unseen.
      place.style.transition = 'none';
      place.style.setProperty('--at', from + 1);
      void place.offsetWidth;
      place.style.transition = '';
      place.style.setProperty('--at', from);
    }
  }
  /** The other pictures come only when the download goes on for a while. */
  function fill() {
    const waiting = loading.querySelectorAll('img[data-src]');
    if (hurried()) return;
    for (const image of waiting) {
      image.fetchPriority = 'low';
      if (image.dataset.srcset) image.srcset = image.dataset.srcset;
      image.src = image.dataset.src;
    }
    if (scene.steps && !still()) timer = setInterval(step, scene.steps.every);
  }
  if (places.length) more = setTimeout(fill, 350);
  if (loading.querySelector('.launchLook') && matchMedia('(hover: hover)').matches && !still()) {
    addEventListener('pointermove', (e) => {
      loading.style.setProperty('--x', ((e.clientX / innerWidth) * 2 - 1).toFixed(3));
      loading.style.setProperty('--y', ((e.clientY / innerHeight) * 2 - 1).toFixed(3));
    }, { signal, passive: true });
  }
  function close() {
    life.abort();
    clearTimeout(more);
    clearInterval(timer);
  }

  return {
    /** value: 0 to 1. */
    progress(value) {
      loading.classList.remove('waiting');
      loading.style.setProperty('--load', value);
      own?.send({ progress: value, state: 'downloading' });
    },
    /** Everything is here, and how long the rest takes is not known. */
    starting() {
      loading.style.setProperty('--load', 1);
      loading.classList.add('waiting');
      own?.send({ progress: 1, state: 'starting' });
    },
    failed() {
      close();
      loading.classList.remove('waiting');
      loading.classList.add('failed');
    },
    close,
    /** The game stands in the opening of the screen, which grows over everything. */
    async open(game) {
      own?.send({ progress: 1, state: 'ready' });
      const moves = !still() && game.animate;
      // A moment to draw the first picture. Otherwise a black hole would open.
      if (moves) await new Promise((done) => setTimeout(done, 180));
      close();
      loading.style.zIndex = -1;
      if (moves) {
        const box = game.getBoundingClientRect();
        const opening = places.find((place) => Number(place.style.getPropertyValue('--at')) === 0) ??
          loading.querySelector('.launchPane');
        const timing = { duration: 820, easing: 'cubic-bezier(.6, 0, .1, 1)', fill: 'both' };
        let from, to;
        if (opening && !scene.round) {
          const r = opening.getBoundingClientRect();
          const round = parseFloat(getComputedStyle(opening).borderTopLeftRadius) || 0;
          from = `inset(${r.top - box.top}px ${box.right - r.right}px ${box.bottom - r.bottom}px ${r.left - box.left}px round ${round}px)`;
          to = 'inset(0px 0px 0px 0px round 0px)';
        } else {
          const r = opening?.getBoundingClientRect() ?? { left: box.left, top: box.top, width: box.width, height: box.height };
          const x = r.left - box.left + r.width / 2, y = r.top - box.top + r.height / 2;
          // Never 0: a browser does not draw a frame that is cut down to nothing, and the game stays black.
          from = `circle(${opening ? r.width / 2 : 1}px at ${x}px ${y}px)`;
          to = `circle(${Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y))}px at ${x}px ${y}px)`;
        }
        for (const part of loading.querySelectorAll('.launchCaption, .launchLine'))
          part.animate([{}, { opacity: 0, translate: part.matches('.launchCaption') ? '0 5%' : 'none' }], { ...timing, duration: 420 });
        const animation = game.animate([{ clipPath: from }, { clipPath: to }], timing);
        // A hidden tab does not draw, and the game must not wait for that.
        await Promise.race([animation.finished.catch(() => {}), new Promise((done) => setTimeout(done, 1200))]);
        animation.cancel();
      }
      loading.hidden = true;
      // Nothing of it stays in memory. A failure later on still has its words and its button.
      loading.querySelector('.launchScene')?.replaceChildren();
      loading.querySelector('.launchPage')?.remove();
    },
  };
}
