import { planCapacity, type CapacitySample, type ScalingTimers, type ScalingPolicy } from 'oblien/autoscaling';

export type RoomScalingPolicy = Pick<ScalingPolicy, 'min' | 'max'> & Partial<Omit<ScalingPolicy, 'min' | 'max'>>;
export type { CapacitySample, ScalingTimers, ScalingDecision } from 'oblien/autoscaling';

/** ONVO's room defaults. No provider calls. The controller checks occupancy before stopping a writer. */
export function planRoomCapacity(
  policy: Readonly<RoomScalingPolicy>,
  sample: Readonly<CapacitySample>,
  timers?: Readonly<ScalingTimers>,
) {
  return planCapacity({
    highWater: 0.9, lowWater: 0.5,
    maxSampleGapMs: 20_000, highHoldMs: 30_000, quietHoldMs: 300_000,
    ...policy,
  }, sample, timers);
}
