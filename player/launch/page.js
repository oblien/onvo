// A loading page of the creator's own. It is one HTML file with everything inside of it, runs in
// a sandbox without an origin, and can not reach the network, the player or the account.
const policy = "default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; " +
  "style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

/** Runs inside of the page, before anything of the creator. */
function guest(start) {
  const root = document.documentElement;
  window.onvo = start;
  function show(next) {
    Object.assign(window.onvo, next);
    root.style.setProperty('--load', window.onvo.progress);
    root.dataset.state = window.onvo.state;
    dispatchEvent(new CustomEvent('onvo:loading', { detail: window.onvo }));
  }
  addEventListener('message', (e) => {
    if (e.source === parent && e.data?.type === 'onvo:loading') show(e.data.data);
  });
  show({});
}

export function pageDocument(html, start) {
  const data = JSON.stringify(start).replace(/</g, '\\u003c');
  return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
    '<style>html,body{margin:0;height:100%;overflow:hidden}</style>' +
    '<script>(' + guest.toString() + ')(' + data + ')</script>' + html;
}

/** source: the HTML itself in a preview, otherwise where load() gets it from. */
export function launchPage(loading, source, { load, signal }) {
  const frame = document.createElement('iframe');
  const data = {
    progress: 0,
    state: 'opening',
    title: loading.querySelector('#loadGame').textContent.trim(),
    dir: loading.dir,
  };
  let shown = false;
  frame.className = 'launchPage';
  frame.title = '';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.referrerPolicy = 'no-referrer';
  const post = () => frame.contentWindow?.postMessage({ type: 'onvo:loading', data }, '*');
  Promise.resolve(source.html ?? load(source, signal)).then((html) => {
    if (signal.aborted) return;
    frame.onload = () => {
      if (shown) return frame.remove(); // It tried to go somewhere else.
      shown = true;
      post();
      frame.classList.add('shown');
    };
    frame.srcdoc = pageDocument(html, data);
    loading.append(frame);
  }).catch(() => {
    // The quiet screen below is there anyway.
  });
  return {
    send(next) {
      Object.assign(data, next);
      if (shown) post();
    },
  };
}
