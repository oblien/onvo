import { useSyncExternalStore } from 'react';
import type { Room, Snapshot } from './index.js';

const empty = () => null;
const idle = () => () => {};

/** The caller owns the connection, including when a component remounts in Strict Mode. */
export function useRoom(room: Room | null): Snapshot | null {
  return useSyncExternalStore<Snapshot | null>(room?.subscribe ?? idle, room?.getSnapshot ?? empty, empty);
}
