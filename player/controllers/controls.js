// The controls over the game step back when nobody touches them, and fold into one round
// button that can be thrown into any corner. It stays there, also in the next game.
const quietAfter = 4000;
const corners = ['tl', 'tr', 'bl', 'br'];

export function controlsUI({ $, root, signal }) {
  const bar = $('bar'), orb = $('orb');
  const key = 'onvo:controls-corner';
  let timer;
  function wake() {
    root.classList.remove('quiet');
    clearTimeout(timer);
    timer = setTimeout(rest, quietAfter);
  }
  function rest() {
    // A mouse or the keyboard on the controls is still using them.
    if (bar.querySelector(':focus-visible') || (matchMedia('(hover: hover)').matches && bar.querySelector(':hover'))) return wake();
    root.classList.add('quiet');
  }
  for (const node of [bar, orb])
    for (const type of ['pointerover', 'pointermove', 'pointerdown', 'focusin']) node.addEventListener(type, wake, { signal });
  // Opening and closing the panel, new requests and messages.
  const observer = new MutationObserver(wake);
  for (const id of ['bar', 'panel', 'requestBadge', 'unread'])
    observer.observe($(id), { attributes: true, attributeFilter: ['hidden'] });
  signal.addEventListener('abort', () => { observer.disconnect(); clearTimeout(timer); }, { once: true });

  let corner;
  try { corner = localStorage.getItem(key); } catch { /* Storage is optional. */ }
  function place(next) {
    root.dataset.corner = corner = corners.includes(next) ? next : 'tl';
    try { localStorage.setItem(key, corner); } catch { /* It still stays for this game. */ }
  }
  place(corner);

  let drag;
  orb.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, last: e, speed: [0, 0] };
    delete orb.dataset.thrown;
    orb.setPointerCapture(e.pointerId);
  }, { signal });
  orb.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return;
    const x = e.clientX - drag.x, y = e.clientY - drag.y;
    if (!('thrown' in orb.dataset) && Math.hypot(x, y) < 6) return;
    orb.dataset.thrown = orb.dataset.dragging = '';
    const elapsed = Math.max(1, e.timeStamp - drag.last.timeStamp);
    drag.speed = [(e.clientX - drag.last.clientX) / elapsed, (e.clientY - drag.last.clientY) / elapsed];
    drag.last = e;
    orb.style.translate = x + 'px ' + y + 'px';
  }, { signal });
  const drop = (e) => {
    if (drag?.id !== e.pointerId) return;
    const { speed } = drag;
    drag = undefined;
    if (!('thrown' in orb.dataset)) return;
    const from = orb.getBoundingClientRect();
    const x = from.left + from.width / 2 + speed[0] * 200, y = from.top + from.height / 2 + speed[1] * 200;
    if (e.type === 'pointerup') place((y < innerHeight / 2 ? 't' : 'b') + (x < innerWidth / 2 ? 'l' : 'r'));
    // From where the hand let go to its new corner, in one move.
    orb.style.translate = '';
    const to = orb.getBoundingClientRect();
    orb.style.translate = from.left - to.left + 'px ' + (from.top - to.top) + 'px';
    void orb.offsetWidth;
    delete orb.dataset.dragging;
    orb.style.translate = '';
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) orb.addEventListener(type, drop, { signal });
  // Letting go is not a tap.
  orb.addEventListener('click', (e) => {
    if ('thrown' in orb.dataset && e.detail) e.stopImmediatePropagation();
    delete orb.dataset.thrown;
  }, { signal, capture: true });
  wake();
}
