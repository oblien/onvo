import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { VMCreateParams } from 'oblien';
import { roomVM, planRoomCapacity } from 'onvo-multiplayer/oblien';

const input = {
  namespace: 'rally-team', network: 'rally-private', hostname: 'rooms-01', image: 'example/rooms:1',
  games: ['rally'], origins: ['https://race.example'], requestId: '4a40cd80-51d4-452a-8fe1-34deaa8d8a52',
};

test('room VM config matches the Oblien SDK, is retryable and contains no credentials', () => {
  const request: VMCreateParams = roomVM(input);
  assert.deepEqual(roomVM(input), request);
  assert.equal(request.config?.network_config?.public_ingress, false);
  assert.equal(request.config?.ssh_access, false);
  assert.equal(request.idempotency_key, input.requestId);
  assert.deepEqual(request.private_networks, [{ name: input.network, hostname: input.hostname, groups: ['rooms'] }]);
  assert.deepEqual(roomVM(input).config.env.map(e => e.key), ['HOST', 'PORT', 'ONVO_GAMES', 'ONVO_ORIGINS', 'ONVO_API_KEY_FILE']);
  const voice = roomVM({ ...input, voice: true });
  assert.deepEqual(voice.config.env.at(-1), {
    key: 'ONVO_LIVEKIT_FILE', value: '/run/oblien-secrets/ONVO_LIVEKIT',
  });
  assert.equal(voice.config.network_config.allow_internet, false);
  assert.throws(() => roomVM({ ...input, games: ['invalid,game'] }));
  assert.throws(() => roomVM({ ...input, origins: ['https://*.example'] }));
  assert.throws(() => roomVM({ ...input, requestId: '' }));
});

test('room sizing uses the published planner and needs continuous quiet time before a drain', () => {
  const size = { min: 1, max: 3 };
  const idle = { now: 400000, lastSampleAt: 399000, complete: true, running: 2, ready: 2, demand: 0, load: 0, allowDrain: true };
  const timers = { quietSince: 1000 };
  assert.equal(planRoomCapacity(size, idle, timers).action, 'drain');
  assert.equal(planRoomCapacity(size, { ...idle, lastSampleAt: 10000 }, timers).action, 'hold');
  assert.equal(planRoomCapacity(size, { ...idle, forecastHigh: true }).action, 'add');
});
