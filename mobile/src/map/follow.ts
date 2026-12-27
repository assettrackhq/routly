// The camera move that follows the replay cursor: a short glide usually, a jump under Reduce Motion.
import { LIMITS } from '@/config/limits';
import type { ReplayCursor } from './port';

export interface FollowMove {
  center: [number, number];
  duration: number;
}

/** Null when follow is off or there is no exact returned point to hold the camera on. */
export function replayFollowMove(
  cursor: ReplayCursor | null | undefined,
  follow: boolean,
  reducedMotion: boolean,
  followMs = LIMITS.replayFollowMs,
): FollowMove | null {
  if (!follow || !cursor) return null;
  return {
    center: [cursor.coordinate[0], cursor.coordinate[1]],
    duration: reducedMotion ? 0 : followMs,
  };
}
