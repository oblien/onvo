const tabs = ['room', 'chat', 'options'];
// How much of the window the sheet of a phone covers. The game stays visible above it.
const detents = [['half', 0.54], ['offer', 0.72], ['tall', 1]];

export function panelUI({ $, root, frame, session, signal, send, toast, showTab, clearInvite }) {
  const panel = $('panel'),
    scrim = $('scrim');
  const isSheet = () => root.dataset.sheet === 'true';
  function rest(detent) {
    panel.dataset.detent = detent;
    panel.style.height = panel.style.translate = '';
  }
  function close() {
    if (panel.hidden) return;
    session.cancel();
    clearInvite();
    panel.hidden = scrim.hidden = true;
    $('bar').inert = $('orb').inert = frame.inert = false;
    send('focus', { active: true });
    frame.focus({ preventScroll: true });
  }
  function open(tab) {
    if (signal.aborted) return;
    if (!session.online) tab = 'options';
    if (panel.hidden) {
      // Every sheet starts low. Choosing a room needs a little more.
      rest(tab === 'room' && !session.room() ? 'offer' : 'half');
      panel.hidden = scrim.hidden = false;
      $('bar').inert = $('orb').inert = frame.inert = true;
      send('focus', { active: false });
    }
    $('error').hidden = true;
    toast('');
    for (const id of tabs) {
      $(id + 'Tab').setAttribute('aria-selected', String(tab === id));
      $(id + 'Tab').tabIndex = tab === id ? 0 : -1;
      $(id + 'Pane').hidden = tab !== id;
    }
    panel.style.setProperty('--tab', tabs.indexOf(tab));
    $('reset').hidden = !!session.room();
    $(tab + 'Pane').scrollTop = 0;
    panel.focus({ preventScroll: true });
    showTab(tab);
  }
  for (const tab of tabs) $(tab + 'Tab').onclick = () => open(tab);
  $('people').onclick = $('invite').onclick = () => open('room');
  $('chat').onclick = () => open('chat');
  $('identity').onclick = () => open('options');
  scrim.onclick = $('resume').onclick = close;
  document.addEventListener(
    'keydown',
    (e) => {
      if (panel.hidden || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        return close();
      }
      if (
        e.target.getAttribute?.('role') === 'tab' && e.target.id &&
        ['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)
      ) {
        e.preventDefault();
        const direction =
          (e.key === 'ArrowRight' ? 1 : -1) * (panel.closest('[dir]')?.dir === 'rtl' ? -1 : 1);
        const n = tabs.findIndex((id) => $(id + 'Tab') === e.target);
        const tab =
          tabs[e.key === 'Home' ? 0 : e.key === 'End' ? 2 : (n + direction + tabs.length) % tabs.length];
        open(tab);
        $(tab + 'Tab').focus();
        return;
      }
      if (e.key === 'Tab') {
        const els = [
          ...panel.querySelectorAll('button:enabled,input:enabled,select:enabled,textarea:enabled,summary,a[href]'),
        ].filter((el) => el.tabIndex >= 0 && el.getClientRects().length);
        if (
          (e.shiftKey && document.activeElement === panel) ||
          document.activeElement === (e.shiftKey ? els[0] : els.at(-1))
        ) {
          e.preventDefault();
          (e.shiftKey ? els.at(-1) : els[0])?.focus();
        }
      }
    },
    { signal },
  );
  // Writing needs the room above the keyboard.
  panel.addEventListener('focusin', (e) => {
    if (isSheet() && e.target.matches('textarea, input:not([type="checkbox"])')) rest('tall');
  });

  // The header moves the sheet between its heights, and away. The content below scrolls normally.
  let drag;
  function start(e) {
    if (!isSheet() || !e.isPrimary || e.target.closest('button')) return;
    drag = {
      id: e.pointerId, y: e.clientY, last: e.clientY, at: e.timeStamp, speed: 0,
      height: panel.offsetHeight,
      // The card of an invitation is as high as its content. It can only be pulled away.
      low: panel.classList.contains('entryCard') ? panel.offsetHeight : fraction('half'),
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    panel.dataset.dragging = '';
  }
  const full = () => parseFloat(getComputedStyle(panel).maxHeight);
  const fraction = (name) => Math.round(full() * detents.find(([id]) => id === name)[1]);
  function move(e) {
    if (drag?.id !== e.pointerId) return;
    const elapsed = e.timeStamp - drag.at;
    if (elapsed > 0) drag.speed = Math.max(-3, Math.min(3, (e.clientY - drag.last) / elapsed));
    drag.last = e.clientY;
    drag.at = e.timeStamp;
    const shown = drag.height - (e.clientY - drag.y);
    panel.style.height = Math.min(full(), Math.max(drag.low, shown)) + 'px';
    panel.style.translate = '0 ' + Math.max(0, drag.low - shown) + 'px';
  }
  function end(e) {
    if (drag?.id !== e.pointerId) return;
    const { height, y, low, speed } = drag;
    drag = undefined;
    delete panel.dataset.dragging;
    if (e.type !== 'pointerup') return rest(panel.dataset.detent);
    // Where the hand was going, not only where it let go.
    const aim = height - (e.clientY - y) - speed * 160;
    if (aim < low - 68) return close();
    const [nearest] = detents
      .map(([id]) => [id, Math.abs(fraction(id) - aim)])
      .sort((a, b) => a[1] - b[1])[0];
    rest(nearest);
  }
  for (const handle of [$('grip'), panel.querySelector('.top')]) {
    handle.addEventListener('pointerdown', start);
    handle.addEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, end);
  }
  return { open, close };
}
