// Shared by ingress, reporting and offline evaluation. Keep this module free
// of providers, environment reads and application dependencies.
export const dayMs = 86_400_000;
export const utcDay = (at: number) => Math.floor(at / dayMs);
export const platformGroup = 'platform.actions';
export const maxPulseSeconds = 120;
export const maxReadyMs = 600_000;
export const meaningfulSeconds = 30;
export const attributionMs = 15 * 60_000;
