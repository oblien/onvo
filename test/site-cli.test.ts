import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createMultiplayer } from 'onvo-multiplayer/server';

const cli = fileURLToPath(new URL('../server/cli.mjs', import.meta.url));
const run = (args: string[], env: Record<string, string> = {}) =>
  promisify(execFile)(process.execPath, [cli, ...args], { timeout: 15000, env });

test('agent commands work offline and leave an existing game intact', async t => {
  const root = await mkdtemp(join(tmpdir(), 'onvo-starter-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, 'my game');
  assert.equal((await run([])).stdout, (await run(['--help'])).stdout);
  const { stdout } = await run(['check', '--json'], { ONVO_API_KEY_FILE: join(root, 'absent') });
  assert.deepEqual(JSON.parse(stdout), { ok: true, passed: ['listen', 'create', 'join', 'chat', 'state', 'teardown'] });
  const guide = await run(['guide']);
  assert.equal(guide.stdout.trim(), (await readFile(new URL('../skills/onvo-multiplayer/SKILL.md', import.meta.url), 'utf8')).trim());
  await run(['init', target]);
  for (const name of ['site.mjs', 'site.html']) {
    assert.equal(await readFile(join(target, name), 'utf8'),
      await readFile(new URL('../examples/' + name, import.meta.url), 'utf8'));
  }
  await writeFile(join(target, 'site.mjs'), 'my game');
  await assert.rejects(run(['init', target]), { code: 1 });
  assert.equal(await readFile(join(target, 'site.mjs'), 'utf8'), 'my game');
});

test('the room CLI serves a private endpoint, drains and rejects malformed media secrets safely', async t => {
  const env = {
    ONVO_API_KEY: 'test_'.repeat(9), ONVO_GAMES: 'rally', ONVO_ORIGINS: 'https://race.example', PORT: '0',
  };
  const secret = 'secret_for_local_test_only';
  await assert.rejects(run(['serve'], { ...env, ONVO_LIVEKIT: secret }), (e: Error & { stderr: string }) =>
    e.stderr.includes('Invalid ONVO_LIVEKIT') && !e.stderr.includes(secret));
  const child = spawn(process.execPath, [cli, 'serve'], { env, timeout: 15000 });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  const [line] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  const port = /port (\d+)/.exec(String(line))?.[1];
  assert.ok(port);
  const endpoint = 'http://127.0.0.1:' + port + '/v3';
  const rooms = createMultiplayer({ endpoint, apiKey: env.ONVO_API_KEY });
  assert.equal((await rooms.stats()).draining, false);
  const stopped = once(child, 'exit', { signal: AbortSignal.timeout(3000) });
  child.kill('SIGTERM');
  assert.equal((await stopped)[0], 0);
});
