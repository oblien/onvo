import type { RoomRates } from './contract.js';

export type Tier = 'free' | 'plus';
export type Benefits = {
  hostedRooms: number;
  playSessions: number;
  lifetimeSeconds: number | null;
  prioritySeconds: number;
  voiceIncluded: boolean;
  audioBitrate: number;
  rates: RoomRates;
};

// The creator sets one room profile for all seats, including guests. Join,
// renewal, transfer and restore must never apply a participant's own tier.
// The connected creator can explicitly promote a live room after verified
// payment. Replaying a promotion cannot change any subsequent host settings.
// Set audioBitrate to zero to exclude voice, or a positive Opus target to
// include it. Null disables the time limit. Empty rooms still release resources.
function plan(values: Omit<Benefits, 'voiceIncluded'>): Benefits {
  return { ...values, voiceIncluded: values.audioBitrate > 0 };
}
export const voiceBitrate = 64_000;
export const benefits: Record<Tier, Benefits> = {
  free: plan({
    hostedRooms: 2,
    playSessions: 4,
    lifetimeSeconds: 2 * 60 * 60,
    prioritySeconds: 0,
    audioBitrate: 0,
    rates: { playerHz: 15, roomHz: 120, playerEvents: 20, roomEvents: 160 },
  }),
  plus: plan({
    hostedRooms: 8,
    playSessions: 12,
    lifetimeSeconds: null,
    prioritySeconds: 30,
    audioBitrate: voiceBitrate,
    rates: { playerHz: 30, roomHz: 240, playerEvents: 40, roomEvents: 320 },
  }),
};

export const admissionPolicy = {
  // Many people may share an exit. Keep these separate from session limits.
  grantsPerIpPerMinute: 30,
  creationsPerIpPerMinute: 30,
  // A bounded head start for Plus lets older Free requests progress.
  queuePressure: 1.1,
  stressedCreatesPerWorkerPerSecond: 4,
  queuePollMs: 3000,
  queueMaxPollMs: 12000,
  queueFront: 64,
  queueIdleMs: 20_000,
  maxWaiting: 50_000,
  ownerClaimSeconds: 120,
  // Keep the host seat and both quotas while the host is away. Only an
  // explicit transfer changes the host. End room always closes immediately.
  hostReturnSeconds: 60,
  // A transfer is a reconnect. Never extend an already disconnected player's lease.
  switchReturnSeconds: 45,
  switchIntervalMs: 5_000,
  switchVoiceHoldMs: 10_000,
  switchHistory: 64,
  approvalSeconds: 60,
  reservationGraceSeconds: 30,
  recoverySeconds: 75,
  grantSeconds: 3600,
  renewBeforeSeconds: 600,
  warningSeconds: 300,
};

// Total simultaneous sockets per public listener, across its reporting
// replicas. Only raise this after verifying the actual public distribution.
export const ingressPolicy = {
  defaultConnections: 1024,
  reconnectPercent: 10,
  observationMs: 20_000,
  ticketMs: 8_000,
  rpcBudgetMs: 5_000,
  observationLagMs: 3_000,
  retryMs: 3_000,
  maxListeners: 128,
  maxFleets: 32,
  // Projections use measured startup time once a VM has become ready.
  initialStartupMs: 30_000,
  forecastHoldMs: 10_000,
  highWater: 0.9,
};

// Keep offline planning and admission on the same rounding and reserve rules.
export function connectionBudget(capacity: number, resume = false) {
  return resume ? capacity : Math.max(1, capacity - Math.ceil((capacity * ingressPolicy.reconnectPercent) / 100));
}

export function gatewayBudget(target: number, gateways: number, resume = false) {
  return connectionBudget(Math.max(1, Math.floor(target * gateways * admissionPolicy.queuePressure)), resume);
}

// Separate thresholds prevent the scheduler oscillating as batching reduces
// packet counts. The timer only exists while movement is pending.
export const motionPolicy = {
  batchAbove: { busy: 0.6, loopMs: 30, framesPerSecond: 16000 },
  speedUpBelow: { busy: 0.4, loopMs: 18, framesPerSecond: 6500 },
};

const valid = (value: number, min: number, max: number) =>
  Number.isSafeInteger(value) && value >= min && value <= max;
export function validateIngressPolicy(p: typeof ingressPolicy) {
  if (
    !valid(p.defaultConnections, 1, 1_000_000) ||
    !valid(p.reconnectPercent, 0, 99) ||
    !valid(p.observationMs, 1000, 60_000) ||
    !valid(p.ticketMs, 5000, 60_000) ||
    !valid(p.rpcBudgetMs, 5000, 60_000) ||
    !valid(p.observationLagMs, 0, 60_000) ||
    !valid(p.retryMs, 1000, 15_000) ||
    !valid(p.maxListeners, 1, 128) ||
    !valid(p.maxFleets, 1, p.maxListeners) ||
    !valid(p.initialStartupMs, 5000, 120000) ||
    !valid(p.forecastHoldMs, 1000, 120000) ||
    !(p.highWater > 0 && p.highWater <= 1)
  )
    throw Error('Invalid gameplay ingress policy');
}
validateIngressPolicy(ingressPolicy);
for (const b of Object.values(benefits)) {
  if (
    !valid(b.hostedRooms, 1, 100) ||
    !valid(b.playSessions, b.hostedRooms, 200) ||
    !valid(b.prioritySeconds, 0, 3600) ||
    (b.audioBitrate !== 0 && !valid(b.audioBitrate, 16_000, 128_000)) ||
    (b.lifetimeSeconds !== null && !valid(b.lifetimeSeconds, 1, 365 * 86400))
  ) {
    throw Error('Invalid room benefits');
  }
}

// For pools that explicitly share a compute or network budget. The controller
// also requires fresh, signed evidence from the voice and game fleets.
export const voiceProtection = {
  holdLoad: 1.05,
  emergencyLoad: 1.2,
  holdSeconds: 30,
  emergencySeconds: 60,
  restoreLoad: 0.75,
  restoreSeconds: 120,
};

// Keep policy edits within the retry and recovery windows supported by the
// player. Polls include up to 250 ms of jitter. Never renew a grant in a loop.
export function validateRoomPolicy(p: typeof admissionPolicy, v: typeof voiceProtection) {
  if (
    !valid(p.grantsPerIpPerMinute, 1, 60_000) ||
    !valid(p.creationsPerIpPerMinute, 1, 60_000) ||
    !Number.isFinite(p.queuePressure) ||
    p.queuePressure <= 0 ||
    !valid(p.stressedCreatesPerWorkerPerSecond, 1, 10000) ||
    !valid(p.queuePollMs, 1000, 15000) ||
    !valid(p.queueMaxPollMs, p.queuePollMs, 15000) ||
    !valid(p.queueIdleMs, p.queueMaxPollMs + 251, 3600000) ||
    !valid(p.maxWaiting, 1, 1_000_000) ||
    !valid(p.queueFront, 1, 1_000_000) ||
    !valid(p.recoverySeconds, 1, 90) ||
    !valid(p.grantSeconds, 60, 86400) ||
    !valid(p.renewBeforeSeconds, 10, p.grantSeconds - 10) ||
    !valid(p.ownerClaimSeconds, 1, p.grantSeconds) ||
    !valid(p.hostReturnSeconds, 1, p.grantSeconds) ||
    !valid(p.approvalSeconds, 1, p.grantSeconds) ||
    !valid(p.reservationGraceSeconds, 1, 3600) ||
    !valid(p.warningSeconds, 0, 365 * 86400)
  )
    throw Error('Invalid room admission policy');
  if (
    ![v.restoreLoad, v.holdLoad, v.emergencyLoad].every((n) => Number.isFinite(n) && n > 0) ||
    v.restoreLoad >= v.holdLoad ||
    v.holdLoad >= v.emergencyLoad ||
    ![v.holdSeconds, v.emergencySeconds, v.restoreSeconds].every((n) => valid(n, 1, 86400))
  )
    throw Error('Invalid voice protection policy');
}
validateRoomPolicy(admissionPolicy, voiceProtection);
