import { launchScreen } from './dist/launch.js';
import { readFile } from 'node:fs/promises';
const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const asset = (file) => readFile(new URL(/* webpackIgnore: true */ './dist/' + file, import.meta.url));
let source;
// Only ONVO's trusted player executes in the parent. Serialize creator input
// as inert JSON. Hosted pages reuse a cacheable player across game builds.
export async function renderPlayer(game, options = {}) {
  const { hosted = false, assetVersion, logo, solo = false, bundle, archive, locale = 'en' } = options;
  const {
    game: id,
    title,
    capacity,
    min_players,
    online,
    guests,
    images,
    pointer_lock,
    version,
    sha256,
    player,
    creator,
    public_rooms,
    page_url,
    players_online,
  } = game;
  // The creator's own loading page only matters while it is the chosen one.
  const loading = player?.loading;
  const settings = loading?.page && loading.scene !== 'custom'
    ? { ...player, loading: { ...loading, page: undefined } } : player;
  const activityV2 = hosted && !solo && process.env.ONVO_ANALYTICS_V2 === '1';
  const config = JSON.stringify({
    game: {
      game: id,
      mode: game.mode,
      link_action: game.link_action,
      title,
      capacity,
      min_players,
      online,
      guests,
      images,
      pointer_lock,
      version,
      sha256,
      player: settings,
      creator,
      public_rooms,
      page_url,
      players_online,
    },
    logo,
    solo,
    bundle: hosted ? undefined : bundle,
    archive,
    locale,
    firstParty: hosted,
    instance: hosted && !solo && game.mode === 'interactive' ? options.instance : undefined,
    activityV2: activityV2 || undefined,
    milestones: (activityV2 && process.env.ONVO_ANALYTICS_MILESTONES === '1') || undefined,
    performanceEnabled: (activityV2 && process.env.ONVO_ANALYTICS_PERFORMANCE === '1') || undefined,
    gameActions: hosted && !solo ? options.gameActions : undefined,
  }).replace(/</g, '\\u003c');
  const client = hosted
    ? `<div id="onvo-start">${launchScreen(game, locale, true, logo)}</div>` + '<script defer fetchpriority="high" src="/onvo-player.js' +
      (assetVersion ? '?v=' + encodeURIComponent(assetVersion) : '') +
      '"></script>'
    : '<script>' +
      (await (source ??= asset('player-host.js').then((b) => b.toString()))).replace(
        /<\/script/gi,
        '<\\/script',
      ) +
      '</script>';
  return (
    '<!doctype html><html lang="' +
    (locale === 'ar' ? 'ar" dir="rtl' : 'en" dir="ltr') +
    '"><head>' +
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">' +
    '<meta name="theme-color" content="#000000"><link rel="icon" href="data:,">' +
    '<title>' +
    escape(title) +
    ' · ONVO</title></head><body style="margin:0;background:#000000">' +
    '<script type="application/json" id="onvo-config">' +
    config +
    '</script>' +
    client +
    '</body></html>'
  );
}
export async function preview(game, bundle, cover) {
  const logo = 'data:image/svg+xml;base64,' + (await asset('logo.svg')).toString('base64');
  return renderPlayer({ ...game, images: [cover] }, { logo, solo: true, bundle });
}

// The same archive reader, sandbox and bridge as the hosted player. Bind only
// to loopback and require the unguessable preview path, even for the archive.
export async function previewFiles(game, files, cover = 'data:,') {
  const { createServer } = await import('node:http');
  const { Readable } = await import('node:stream');
  const { packGame } = await import(/* webpackIgnore: true */ './dist/upload.js');
  const { blob, declaration, key } = await packGame(files);
  const path = '/' + crypto.randomUUID() + '/';
  let host, html;
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (html && req.method === 'GET' && req.headers.host === host) {
      if (req.url === path) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(html);
      }
      if (req.url === path + 'game.zip') {
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': blob.size });
        return Readable.fromWeb(blob.stream()).pipe(res);
      }
    }
    res.writeHead(404).end();
  });
  const close = () => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  host = '127.0.0.1:' + server.address().port;
  const url = 'http://' + host + path;
  try {
    const archive = { ...declaration, key, url: url + 'game.zip' };
    const logo = 'data:image/svg+xml;base64,' + (await asset('logo.svg')).toString('base64');
    html = await renderPlayer({ ...game, online: false, images: [cover] }, { logo, solo: true, archive });
    return { url, close };
  } catch (error) {
    await close();
    throw error;
  }
}

// The normal website can require sign-in for a direct game link. Only the
// development server accepts this explicit opt-in, and only for guest games.
export function labPlayerURL(input) {
  const url = new URL(input);
  if (
    url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
    /^\/game\/[a-z0-9][a-z0-9_-]{0,62}(?:\/index\.html)?$/.test(url.pathname) &&
    !url.searchParams.has('join') &&
    !url.searchParams.has('preview')
  ) url.searchParams.set('lab', '1');
  return url.href;
}
