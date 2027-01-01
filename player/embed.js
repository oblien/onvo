// Both ends of this handshake stay on the ONVO origin. No grant is ever
// sent to the embedding site, the game frame, a URL or persistent storage.
export function embedLauncher(root, start) {
  const { id, state, game, version } = root.dataset;
  const locale = document.documentElement.lang === 'ar' ? 'ar' : 'en';
  const notice = root.querySelector('[role=status]');
  const primary = root.querySelector('#continue');
  const guest = root.querySelector('#guest');
  const path = '/embed/' + id + '/connect';
  let popup, timer, challenge;
  function busy(value) {
    primary.disabled = value;
    if (guest) guest.disabled = value;
  }
  function stop() {
    clearInterval(timer);
    window.removeEventListener('message', receive);
    popup = challenge = undefined;
    busy(false);
  }
  function failure() {
    stop();
    notice.textContent = locale === 'ar' ? 'تعذر الاتصال. حاول مرة أخرى أو افتح اللعبة على ONVO.'
      : 'Couldn’t connect. Try again or open the game on ONVO.';
  }
  async function release(mode) {
    const response = await fetch(path, {
      method: 'POST', credentials: mode === 'guest' ? 'omit' : 'same-origin',
      headers: { 'x-onvo-embed': mode }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(25000),
    });
    if (!response.ok) throw Error('Game unavailable');
    const data = await response.json();
    if (data.game.game !== game || data.game.version !== Number(version)) throw Error('Release changed');
    return data;
  }
  function play({ game: release, archive, token }) {
    if (release.game !== game || release.version !== Number(version)) return failure();
    stop();
    root.remove();
    start({ game: release, archive, locale, firstParty: false, embedded: true, ...(token && { getToken: () => token }) });
  }
  function receive(event) {
    if (!popup || event.source !== popup || event.origin !== location.origin ||
        event.data?.type !== 'onvo:player' || event.data.id !== id || event.data.state !== challenge ||
        !event.data.release?.token) return;
    play(event.data.release);
  }
  if (state) {
    primary.onclick = async () => {
      if (window.self !== window.top || !window.opener || window.opener.closed) return failure();
      busy(true);
      try {
        const data = await release('account');
        window.opener.postMessage({ type: 'onvo:player', id, state, release: data }, location.origin);
        window.close();
      } catch { failure(); }
    };
    return;
  }
  if (guest) guest.onclick = async () => {
    busy(true);
    try { play(await release('guest')); } catch { failure(); }
  };
  primary.onclick = () => {
    notice.textContent = '';
    challenge = crypto.randomUUID();
    popup = window.open(path + '?state=' + challenge, '_blank', 'popup,width=470,height=710');
    if (!popup) return failure();
    busy(true);
    window.addEventListener('message', receive);
    const expires = Date.now() + 300000;
    timer = setInterval(() => {
      if (Date.now() >= expires || popup?.closed) stop();
    }, 750);
  };
  window.addEventListener('pagehide', stop, { once: true });
}
