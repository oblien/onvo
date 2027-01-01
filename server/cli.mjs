#!/usr/bin/env node
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createRoomServer, liveKit } from 'onvo-multiplayer/server';

const configured = process.env.ONVO_API_KEY_FILE || process.env.ONVO_API_KEY;
const [command = configured ? 'serve' : 'help', ...args] = process.argv.slice(2);
const values = name => (process.env[name] || '').split(',').map(s => s.trim()).filter(Boolean);
const number = (name, fallback) => process.env[name] === undefined ? fallback : Number(process.env[name]);
const help = `ONVO multiplayer for games
Add online rooms, voice and text chat, and shared game state.

  npx onvo init [directory]  Copy the starter into a new directory
  npx onvo demo              Run two players locally, no keys or cloud resources
  npx onvo check [--json]    Test two local players, chat and shared state
  npx onvo guide             Print integration instructions for coding agents
  npx onvo serve             Run the private room service

See docs/quickstart.md for setup, docs/oblien.md for private room VMs
and docs/onvo-api.md for games hosted by ONVO.`;
if (command !== 'serve') {
  if (command === 'init' && args.length <= 1 && !args[0]?.startsWith('-')) {
    const folder = resolve(args[0] ?? 'onvo-starter');
    // Never touch an existing folder. The starter uses the project's installed SDK.
    try { await mkdir(folder); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      console.error('That path already exists. Choose a new directory for the ONVO starter.');
      process.exit(1);
    }
    for (const name of ['site.mjs', 'site.html']) {
      await copyFile(new URL('../examples/' + name, import.meta.url), join(folder, name), constants.COPYFILE_EXCL);
    }
    console.log('Starter created. Run node ' + JSON.stringify(join(folder, 'site.mjs')));
  } else if (command === 'check' && (!args.length || (args.length === 1 && args[0] === '--json'))) {
    const { check } = await import('./check.mjs');
    await check(args[0] === '--json');
  } else if (command === 'guide' && !args.length) {
    console.log(await readFile(new URL('../skills/onvo-multiplayer/SKILL.md', import.meta.url), 'utf8'));
  } else if (command === 'demo' && !args.length) {
    await import('../examples/site.mjs');
  } else {
    console.log(help);
    if (!['help', '--help', '-h'].includes(command)) process.exitCode = 1;
  }
} else if (args.length) {
  console.log(help);
  process.exitCode = 1;
} else {
  await serve();
}

// Oblien delivers VM secrets after boot. Start no listener until the file exists.
async function secret(name) {
  const path = process.env[name + '_FILE'];
  if (!path) return process.env[name];
  const deadline = Date.now() + 300000;
  for (;;) {
    try { return (await readFile(path, 'utf8')).trim(); }
    catch (error) {
      if (error.code !== 'ENOENT' || Date.now() >= deadline) throw error;
      await sleep(500);
    }
  }
}

async function serve() {
  const [apiKey, config] = await Promise.all([secret('ONVO_API_KEY'), secret('ONVO_LIVEKIT')]);
  if (!apiKey) throw Error('Set ONVO_API_KEY to a separate room service key');
  let voice;
  if (config !== undefined) {
    try { voice = await liveKit(JSON.parse(config)); }
    catch (error) {
      // Do not leak credentials in JSON or URL parser errors.
      if (error?.code === 'ERR_MODULE_NOT_FOUND') throw Error('Install livekit-server-sdk to enable voice');
      throw Error('Invalid ONVO_LIVEKIT configuration');
    }
  }
  const server = createRoomServer({
    apiKey, voice,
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
}
