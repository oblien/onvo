#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { createRoomServer } from 'onvo/server';

const values = name => (process.env[name] || '').split(',').map(s => s.trim()).filter(Boolean);
const number = (name, fallback) => process.env[name] === undefined ? fallback : Number(process.env[name]);
// Oblien delivers VM secrets after boot. Start no listener until the file exists.
async function serviceKey() {
  const path = process.env.ONVO_API_KEY_FILE;
  if (!path) {
    if (!process.env.ONVO_API_KEY) throw Error('Set ONVO_API_KEY to a separate room service key');
    return process.env.ONVO_API_KEY;
  }
  const deadline = Date.now() + 300000;
  for (;;) {
    try { return (await readFile(path, 'utf8')).trim(); }
    catch (error) {
      if (error.code !== 'ENOENT' || Date.now() >= deadline) throw error;
      await sleep(500);
    }
  }
}

const server = createRoomServer({
  apiKey: await serviceKey(),
  games: values('ONVO_GAMES'),
  origins: values('ONVO_ORIGINS'),
  limits: {
    rooms: number('ONVO_MAX_ROOMS'),
    grants: number('ONVO_MAX_GRANTS'),
    sockets: number('ONVO_MAX_SOCKETS'),
  },
});
const { port } = await server.listen(number('PORT', 4179), process.env.HOST || '127.0.0.1');
console.log('ONVO rooms listening on port ' + port);
let draining = false;
function shutdown() {
  if (draining) return;
  draining = true;
  server.drain();
  console.log('Draining ONVO rooms');
  const timer = setInterval(async () => {
    const { rooms, tickets, sockets } = server.stats();
    if (rooms || sockets || tickets) return;
    clearInterval(timer);
    await server.close();
  }, 250);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
