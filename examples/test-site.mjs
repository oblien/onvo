import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const child = spawn(process.execPath, [fileURLToPath(new URL('site.mjs', import.meta.url))], {
  env: { ...process.env, DEMO_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
try {
  const [line] = await once(child.stdout, 'data');
  const url = /http:\/\/127\.0\.0\.1:\d+/.exec(String(line))[0];
  browser = await chromium.launch();
  const host = await browser.newPage(), peer = await browser.newPage({ viewport: { width: 375, height: 740 } });
  const errors = [];
  for (const page of [host, peer]) {
    page.setDefaultTimeout(5000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', req => assert.doesNotMatch(req.url(), /\/site\/|[?&](?:key|token)=/));
  }
  await host.goto(url);
  await host.locator('#create').click();
  await host.locator('#room').waitFor();
  await peer.goto(url);
  await peer.getByText('Join', { exact: true }).click();
  await host.locator('#info').filter({ hasText: 'Player 1 · Player 2' }).waitFor();
  await peer.getByPlaceholder('Send a message').fill('Ready');
  await peer.getByText('Send', { exact: true }).click();
  await host.locator('#messages').getByText('Player 2 · Ready').waitFor();
  await host.locator('#point').click();
  await peer.getByText('Score 1').waitFor();
  assert.ok(await peer.locator('#point').isHidden());
  await host.locator('#leave').click();
  await peer.locator('#lobby').waitFor();
  assert.deepEqual(errors, []);
  console.log('Passed two-browser room admission, chat, shared score, host permissions and teardown.');
} finally {
  await browser?.close();
  child.kill('SIGINT');
}
