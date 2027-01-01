// Stripe must open in the original click task on mobile. Only navigate the
// detached tab once the server returns a verified checkout origin.
export async function stripeTab<T extends { url: string }>(
  title: string,
  signal: AbortSignal,
  begin: () => Promise<T>,
  current: () => boolean,
) {
  if (signal.aborted || window.self !== window.top || !current()) throw Error('session_changed');
  const tab = window.open('about:blank', '_blank');
  if (!tab) throw Error('popup_blocked');
  try {
    tab.opener = null;
    tab.document.title = title;
    tab.document.body.style.cssText =
      'background:#080908;color:white;display:grid;place-items:center;height:90vh;font:600 19px system-ui';
    tab.document.body.textContent = title;
    const result = await begin();
    const target = new URL(result.url);
    if (
      signal.aborted ||
      tab.closed ||
      !current() ||
      target.origin !== 'https://checkout.stripe.com' ||
      target.username ||
      target.password
    )
      throw Error('invalid_checkout');
    tab.location.replace(target.href);
    return { tab, result };
  } catch (e) {
    tab.close();
    throw e;
  }
}

// Focus and cross-tab messages are only wake-ups. Verify each order on the
// server, back off between reads, and stop entirely after the checkout ends.
export function observeCheckout({
  signal,
  read,
  timeout,
  immediate = false,
  channel = 'onvo-checkout',
}: {
  signal: AbortSignal;
  read: (signal: AbortSignal) => Promise<boolean>;
  timeout: () => void;
  immediate?: boolean;
  channel?: string;
}) {
  const life = new AbortController();
  const options = { signal: life.signal };
  const deadline = Date.now() + 15 * 60_000;
  let notice: BroadcastChannel | undefined,
    timer = 0,
    reads = 0,
    last = 0,
    running = false,
    wake = false;
  function stop() {
    clearTimeout(timer);
    notice?.close();
    life.abort();
    signal.removeEventListener('abort', stop);
  }
  function schedule(ms: number) {
    clearTimeout(timer);
    timer = window.setTimeout(verify, Math.min(ms, Math.max(0, deadline - Date.now())));
  }
  async function verify() {
    if (signal.aborted || life.signal.aborted || running) return;
    if (Date.now() >= deadline) {
      stop();
      return timeout();
    }
    if (document.hidden) return schedule(30000);
    running = true;
    last = Date.now();
    try {
      if (await read(life.signal)) return stop();
    } catch {
      /* Transient network errors cannot settle a purchase. */
    } finally {
      running = false;
    }
    if (life.signal.aborted) return;
    schedule(wake ? 1200 : Math.min(30000, 2000 * 2 ** Math.min(++reads, 4)));
    wake = false;
  }
  function refresh() {
    if (life.signal.aborted || document.hidden) return;
    if (running) {
      wake = true;
      return;
    }
    schedule(Math.max(100, 1200 - (Date.now() - last)));
  }
  signal.addEventListener('abort', stop, { once: true });
  window.addEventListener('focus', refresh, options);
  window.addEventListener('online', refresh, options);
  document.addEventListener('visibilitychange', refresh, options);
  try {
    notice = new BroadcastChannel(channel);
    notice.onmessage = refresh;
  } catch {
    /* Private browsing may disable this optimization. */
  }
  schedule(immediate ? 0 : 2200);
  return Object.assign(stop, { refresh });
}
