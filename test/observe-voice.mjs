import assert from 'node:assert/strict';

export async function observeVoice(page) {
  // Verify receipt on the actual RTCPeerConnection and independently track device lifetime.
  await page.addInitScript(() => {
    if (top !== window) return;
    window.WebSocket = class extends window.WebSocket {
      constructor(...args) {
        super(...args);
        if (new URL(this.url).pathname === '/v3/play/socket')
          window.dropGameSocket = () => this.close(3001, 'test_disconnect');
      }
    };
    window.microphones = [];
    window.requests = [];
    const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      window.requests.push({ active: navigator.userActivation.isActive, video: constraints.video });
      const stream = await capture(constraints);
      window.microphones.push(...stream.getAudioTracks());
      if (window.delayCapture)
        await new Promise((resolve) => {
          window.finishCapture = resolve;
        });
      return stream;
    };
    const peers = [];
    window.RTCPeerConnection = class extends window.RTCPeerConnection {
      constructor(...args) {
        super(...args);
        peers.push(this);
      }
    };
    window.received = async () => {
      let packets = 0,
        energy = 0;
      for (const pc of peers)
        if (pc.connectionState === 'connected') {
          (await pc.getStats()).forEach((s) => {
            if (s.type === 'inbound-rtp' && s.kind === 'audio') {
              packets += s.packetsReceived;
              energy += s.totalAudioEnergy ?? 0;
            }
          });
        }
      return { packets, energy };
    };
    window.audioStats = async () => {
      const sample = {
        inbound: 0,
        received: 0,
        sent: 0,
        loss: 0,
        concealed: 0,
        total: 0,
        energy: 0,
        paths: [],
        bitrate: 0,
      };
      for (const pc of peers) {
        if (pc.connectionState !== 'connected') continue;
        for (const sender of pc.getSenders())
          if (sender.track?.kind === 'audio')
            sample.bitrate = sender.getParameters().encodings[0]?.maxBitrate ?? 0;
        const stats = await pc.getStats();
        stats.forEach((s) => {
          if (s.type === 'inbound-rtp' && s.kind === 'audio') {
            sample.inbound++;
            sample.received += s.packetsReceived;
            sample.energy += s.totalAudioEnergy ?? 0;
            sample.loss += s.packetsLost ?? 0;
            sample.concealed += s.concealedSamples ?? 0;
            sample.total += s.totalSamplesReceived ?? 0;
          }
          if (s.type === 'outbound-rtp' && s.kind === 'audio') sample.sent += s.packetsSent;
          if (s.type === 'transport' && s.selectedCandidatePairId) {
            const pair = stats.get(s.selectedCandidatePairId);
            const local = stats.get(pair.localCandidateId);
            const remote = stats.get(pair.remoteCandidateId);
            sample.paths.push({
              protocol: local.protocol,
              relay: local.relayProtocol || null,
              remotePort: remote.port,
            });
          }
        });
      }
      return sample;
    };
  });
}

const micOn = (page) =>
  page.waitForFunction(() =>
    window.microphones.some((track) => track.readyState === 'live' && track.enabled),
  );
const micOff = (page) =>
  page.waitForFunction(() => window.microphones.every((track) => track.readyState === 'ended'));
const status = (page, text) =>
  page.waitForFunction((t) => document.querySelector('#voiceStatus').textContent === t, text);
export async function listening(page) {
  await page.waitForFunction(
    () =>
      ['webrtc', 'unavailable', 'unsupported'].includes(
        document.querySelector('#voiceBox').dataset.transport,
      ),
    undefined,
    { timeout: 40000 },
  );
  const { connected, problem } = await page.evaluate(() => ({
    connected: document.querySelector('#voiceBox').dataset.connected === 'true',
    problem:
      document.querySelector('#voiceHint').textContent || document.querySelector('#voiceStatus').textContent,
  }));
  assert.ok(connected, 'Voice startup failed. ' + problem);
  await status(page, 'Mic off');
}
async function hear(page) {
  const deadline = Date.now() + 13000;
  let sample;
  do {
    await page.waitForTimeout(140);
    sample = await page.evaluate(() => window.received());
  } while (Date.now() < deadline && !(sample.packets > 15 && sample.energy > 0.000001));
  assert.ok(
    sample.packets > 15 && sample.energy > 0.000001,
    'Expected incoming audio packets and nonzero audio energy',
  );
  await page.waitForFunction(() =>
    [...document.querySelectorAll('audio[data-voice-peer]')].some((a) => !a.paused && a.currentTime > 0),
  );
  console.log('Received audio', sample);
}
export { micOn, micOff, status, hear };
