import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { VMCreateParams } from 'oblien';
import { roomVM } from 'onvo/oblien';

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
  assert.throws(() => roomVM({ ...input, games: ['invalid,game'] }));
  assert.throws(() => roomVM({ ...input, origins: ['https://*.example'] }));
  assert.throws(() => roomVM({ ...input, requestId: '' }));
});
