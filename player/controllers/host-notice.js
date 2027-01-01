// The worker sends a deadline once. Only the local text changes each second.
export function hostNotice({ $, t, signal, session, toast }) {
  const box = $('hostNotice'), button = $('hostReturn');
  let timer, revision = 0;
  function clear() {
    revision++;
    clearTimeout(timer);
    box.hidden = true;
    button.onclick = null;
  }
  signal.addEventListener('abort', clear, { once: true });
  function countdown(deadline, roomId, resumeGame = false) {
    clear();
    const version = revision;
    $('hostMessage').textContent = t(roomId ? 'Your room closes in' : 'Host away · Room closes in');
    button.hidden = !roomId;
    button.disabled = false;
    if (roomId) button.onclick = async () => {
      button.disabled = true;
      await session.enter(roomId, {}, resumeGame);
      if (revision === version) button.disabled = false;
    };
    function tick() {
      if (version !== revision) return;
      const left = Math.ceil((deadline - Date.now()) / 1000);
      if (left <= 0) return clear();
      $('hostTime').textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
      box.hidden = false;
      timer = setTimeout(tick, 1000);
    }
    tick();
  }
  return {
    sync(s) {
      if (s.hostReturnAt) return countdown(s.hostReturnAt);
      if (!box.hidden && button.hidden) toast(t('Host is back'));
      clear();
    },
    async leave(reason, old, departure) {
      clear();
      const last = old?.getSnapshot();
      if ((reason && reason !== 'session_moved') || !last || last.hostId !== last.selfId) return;
      // Wait for the worker's durable leave acknowledgement. Only the
      // original sign-in session can see the rejoin action.
      const version = revision;
      await departure;
      if (signal.aborted || revision !== version) return;
      try {
        const info = await session.info(old.id);
        if ((info.claimOwner || info.resumeGame) && info.hostReturnAt && revision === version)
          countdown(info.hostReturnAt, old.id, info.resumeGame);
      } catch {
        // Already closed, expired, or offline. Never retry a room command.
      }
    },
  };
}
