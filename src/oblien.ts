export { planRoomCapacity, type RoomScalingPolicy, type CapacitySample, type ScalingDecision, type ScalingTimers } from './room-scaling.js';

/** A prepared image must contain the installed ONVO SDK at /app/node_modules/onvo-multiplayer. */
export type RoomVMConfig = {
  namespace: string;
  network: string;
  hostname: string;
  image: string;
  /** Persist before calling Oblien and reuse on every retry for the same VM. */
  requestId: string;
  games: readonly string[];
  origins: readonly string[];
  /** Wait for a private ONVO_LIVEKIT JSON secret before accepting players. */
  voice?: boolean;
  region?: string;
  cpus?: number;
  memoryMB?: number;
  diskMB?: number;
};

/** Construct an Oblien VM request without credentials, network calls or provisioning. */
export function roomVM(input: RoomVMConfig) {
  const { namespace, network, hostname, image, requestId, games, origins, region } = input;
  if (![namespace, network, hostname].every(v => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(v)))
    throw Error('Expected namespace, private network and hostname');
  if (!image?.trim() || !requestId?.trim()) throw Error('Expected a prepared image and a stable request ID');
  if (!games.length || games.some(v => !/^[a-z0-9_-]{1,64}$/.test(v))) throw Error('Invalid game ID');
  if (!origins.length || origins.some(v => !v.startsWith('https://') || /[*,]/.test(v) || new URL(v).origin !== v))
    throw Error('Expected exact HTTPS origins');
  const cpus = input.cpus ?? 2;
  const memory_mb = input.memoryMB ?? 2048;
  const disk_size_mb = input.diskMB ?? 8192;
  if (![cpus, memory_mb, disk_size_mb].every(v => Number.isSafeInteger(v) && v > 0)) throw Error('Invalid VM size');
  return {
    namespace, name: hostname, image,
    mode: 'permanent' as const,
    idempotency_key: requestId,
    ...(region ? { region } : {}),
    cpus, memory_mb, disk_size_mb,
    labels: { onvo_role: 'rooms' },
    private_networks: [{ name: network, hostname, groups: ['rooms'] }],
    config: {
      static_network: true,
      ssh_access: false,
      network_config: { public_ingress: false, allow_internet: false },
      cmd: ['node', '/app/node_modules/onvo-multiplayer/server/cli.mjs'],
      env: [
        { key: 'HOST', value: '0.0.0.0' },
        { key: 'PORT', value: '4179' },
        { key: 'ONVO_GAMES', value: games.join(',') },
        { key: 'ONVO_ORIGINS', value: origins.join(',') },
        { key: 'ONVO_API_KEY_FILE', value: '/run/oblien-secrets/ONVO_API_KEY' },
        ...(input.voice ? [{ key: 'ONVO_LIVEKIT_FILE', value: '/run/oblien-secrets/ONVO_LIVEKIT' }] : []),
      ],
    },
  };
}
