// Loopback demo only. Replace the synthetic identity below with your site's session.
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createMultiplayer, createRoomServer, liveKit } from 'onvo-multiplayer/server';

const gameId = 'lobby';
const apiKey = randomBytes(32).toString('base64url');
const site = createServer();
site.listen(Number(process.env.DEMO_PORT ?? 4180), '127.0.0.1');
await once(site, 'listening');
const origin = 'http://127.0.0.1:' + site.address().port;
// The demo only connects to an explicitly selected local media server.
let voice;
if (process.env.ONVO_DEMO_VOICE) {
  const url = new URL(process.env.ONVO_DEMO_VOICE);
  if (url.protocol !== 'ws:' || url.hostname !== '127.0.0.1') throw Error('Use a loopback demo voice server');
  voice = await liveKit({ url: url.origin, apiKey: process.env.ONVO_DEMO_KEY, secret: process.env.ONVO_DEMO_SECRET });
}
const rooms = createRoomServer({ apiKey, games: [gameId], origins: [origin], voice });
const { port } = await rooms.listen();
const endpoint = 'http://127.0.0.1:' + port + '/v3';
const control = createMultiplayer({ endpoint, apiKey });
const html = await readFile(new URL('./site.html', import.meta.url));
const sdk = import.meta.resolve('onvo-multiplayer');
const scripts = new Map([['/sdk.js', await readFile(new URL('browser.js', sdk))]]);
if (voice) {
  for (const name of ['voice.js', 'livekit.js']) scripts.set('/' + name, await readFile(new URL(name, sdk)));
}
let users = 0;
site.on('request', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.headers.host !== new URL(origin).host) return res.writeHead(400).end();
  if (req.url === '/' && req.method === 'GET') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(html);
  if (req.method === 'GET' && scripts.has(req.url)) {
    return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(scripts.get(req.url));
  }
  if (req.url !== '/session' || req.method !== 'POST' || req.headers.origin !== origin)
    return res.writeHead(403).end();
  const user = { userId: randomUUID(), displayName: 'Player ' + ++users };
  try {
    const { token } = await control.issueGrant({ ...user, gameId });
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      endpoint, gameId, token, name: user.displayName,
    }));
  } catch {
    res.writeHead(503).end();
  }
});
console.log('Open two tabs at ' + origin);
process.once('SIGINT', async () => { site.close(); await rooms.close(); });
