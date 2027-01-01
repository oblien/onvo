import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { hear, micOff, micOn, observeVoice } from '../test/observe-voice.mjs';
const audio = Boolean(process.env.ONVO_DEMO_VOICE);
const child = spawn(process.execPath, [fileURLToPath(new URL('site.mjs', import.meta.url))], {
  env: { ...process.env, DEMO_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
try {
  const [line] = await once(child.stdout, 'data');
  const url = /http:\/\/127\.0\.0\.1:\d+/.exec(String(line))[0];
  browser = await chromium.launch(audio ? {
    channel: 'chromium',
    args: ['--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  } : {});
  const host = await browser.newPage(), peer = await browser.newPage({ viewport: { width: 375, height: 740 } });
  const errors = [];
  for (const page of [host, peer]) {
    page.setDefaultTimeout(audio ? 20000 : 5000);
    if (audio) {
      await page.context().grantPermissions(['microphone'], { origin: url });
      await observeVoice(page);
    } else {
      page.on('request', req => assert.doesNotMatch(req.url(), /\/(?:voice|livekit)\.js$/));
    }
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
  if (audio) {
    for (const page of [host, peer]) {
      await page.locator('#voice').filter({ hasText: 'Listening' }).waitFor();
      assert.equal(await page.evaluate(() => window.requests.length), 0);
    }
    const publish = async () => {
      const unlock = host.getByText('Enable audio', { exact: true });
      if (await unlock.isVisible()) await unlock.click();
      await host.getByText('Turn mic on', { exact: true }).click();
      await micOn(host);
      await host.locator('#voice').filter({ hasText: 'Mic live' }).waitFor();
    };
    await publish();
    assert.ok(await host.evaluate(() => window.requests.every(r => r.active && !r.video)));
    await hear(peer);
    await host.locator('#mic').click();
    await micOff(host);
    await host.locator('#voice').filter({ hasText: 'Listening' }).waitFor();
    await publish();
    assert.equal(await peer.evaluate(() => window.requests.length), 0);
  } else {
    assert.ok(await peer.locator('#audio').isHidden());
  }
  await host.locator('#leave').click();
  await peer.locator('#lobby').waitFor();
  if (audio) {
    await micOff(host);
    await peer.waitForFunction(() => !document.querySelector('audio[data-voice-peer]'));
    console.log('Passed voice joins, opt-in capture, audio delivery, mic off and teardown.');
  }
  assert.deepEqual(errors, []);
  console.log('Passed two-browser room admission, chat, shared score, host permissions and teardown.');
} finally {
  await browser?.close();
  child.kill('SIGINT');
}
