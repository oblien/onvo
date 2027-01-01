import type { Room } from 'onvo-multiplayer';

export type VoiceSnapshot = Readonly<{
  supported: boolean;
  available: boolean;
  enabled: boolean;
  joined: boolean;
  allowed: boolean;
  live: boolean;
  pending: boolean;
  capturing: boolean;
  switching: boolean;
  unavailable: boolean;
  needsGesture: boolean;
  reconnecting: boolean;
}>;
export interface VoiceEvents {
  onHint?(message: string, announce: boolean): void;
  onSpeakers?(read: (seatId: string) => {
    silenced: boolean; connected: boolean; speaking: boolean; mic: boolean;
  }): void;
  onInputs?(devices: MediaDeviceInfo[], selected: string): void;
  onSelected?(deviceId: string): void;
  /** 0–4. Omit to avoid running a microphone level analyser. */
  onLevel?(level: number): void;
}
export interface VoiceConnection {
  getSnapshot(): VoiceSnapshot;
  subscribe(listener: () => void): () => void;
  /** Bind to a deliberate button press. A second press releases the microphone. */
  toggleMic(): void;
  /** Retry a failed connection or unlock audio on a user gesture. */
  retry(): void;
  /** Silence a peer for this listener only. */
  toggleMute(seatId: string): void;
  selectInput(deviceId: string): Promise<void>;
  mix(positions: Record<string, [number, number] | [number, number, number]>): void;
  destroy(): void;
}
/** Attach once per joined room. Listening starts automatically with the mic off. */
export declare function connectVoice(room: Room, events?: VoiceEvents): VoiceConnection;
