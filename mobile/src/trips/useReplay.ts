// A replay clock over a track's returned points: play, pause, seek, speed, follow and the reading
// the cursor shows. No position is ever held between returned points.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useWatching } from '@/api/hooks';
import type { TrackPoint } from '@/api/schema';
import type { ReplayCursor } from '@/map';
import {
  frameHoldMs,
  framesOf,
  mapCursor,
  pauseClock,
  playClock,
  type ReplayClock,
  type ReplayFrame,
  type ReplayReading,
  type ReplaySpeed,
  type ReplayWindow,
  readingAt,
  restoreClock,
  type SavedReplay,
  seekClock,
  setClockSpeed,
  skipClock,
  stepClock,
} from './replay';

export interface Replay {
  /** The window key the current clock was built for; a changed day reads a different key. */
  key: string;
  clock: ReplayClock;
  frames: ReplayFrame[];
  reading: ReplayReading;
  cursor: ReplayCursor | null;
  follow: boolean;
  toggle: () => void;
  seek: (at: number) => void;
  setSpeed: (speed: ReplaySpeed) => void;
  skip: (direction: -1 | 1) => void;
  setFollow: (on: boolean) => void;
}

const windowKey = (window: ReplayWindow): string => `${window.from}:${window.to}`;

/** Plays `points` inside one window; `saved` restores a paused time, speed and follow choice. */
export function useReplay(
  points: readonly TrackPoint[],
  window: ReplayWindow,
  saved?: Pick<SavedReplay, 'at' | 'speed' | 'follow'> | null,
): Replay {
  const { from, to } = window;
  const key = windowKey(window);
  // A screen behind another screen or an app in a pocket is nobody's replay: it stops at the
  // moment it was left and stays paused there when looked at again.
  const watching = useWatching();
  const frames = useMemo(() => framesOf(points, { from, to }), [points, from, to]);
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const [held, setHeld] = useState(() => ({
    key,
    clock: restoreClock({ from, to }, frames, saved),
    follow: saved?.follow ?? false,
  }));
  // A restored time stays where the person left it; without one, a pending read lands on the first
  // returned point rather than holding the cursor at silent midnight.
  const settled = useRef(saved?.at !== undefined);

  useEffect(() => {
    if (held.key === key) return;
    const restored = restoreClock({ from, to }, frames, savedRef.current);
    settled.current = savedRef.current?.at !== undefined;
    setHeld({
      key,
      clock: restored,
      follow: savedRef.current?.follow ?? false,
    });
  }, [held.key, key, from, to, frames]);

  useEffect(() => {
    if (settled.current || frames.length === 0) return;
    settled.current = true;
    setHeld((current) => ({
      ...current,
      clock: { ...current.clock, at: frames[0]!.at, playing: false },
    }));
  }, [frames]);

  useEffect(() => {
    if (watching || !held.clock.playing) return;
    setHeld((current) =>
      current.clock.playing ? { ...current, clock: pauseClock(current.clock) } : current,
    );
  }, [watching, held.clock.playing]);

  useEffect(() => {
    if (!watching || !held.clock.playing) return;
    const at = held.clock.at;
    const timer = setTimeout(
      () =>
        setHeld((current) => ({
          ...current,
          clock:
            current.clock.playing && current.clock.at === at
              ? stepClock(current.clock, frames)
              : current.clock,
        })),
      frameHoldMs(held.clock.speed),
    );
    return () => clearTimeout(timer);
  }, [watching, held.clock.playing, held.clock.at, held.clock.speed, frames]);

  const reading = useMemo(
    () => readingAt(points, { from, to }, held.clock.at),
    [points, from, to, held.clock.at],
  );
  const cursor = useMemo(() => mapCursor(reading), [reading]);

  return {
    key: held.key,
    clock: held.clock,
    frames,
    reading,
    cursor,
    follow: held.follow,
    toggle: () =>
      setHeld((current) => ({
        ...current,
        clock: current.clock.playing ? pauseClock(current.clock) : playClock(current.clock, frames),
      })),
    seek: (at: number) =>
      setHeld((current) => ({
        ...current,
        clock: seekClock(current.clock, { from, to }, at),
      })),
    setSpeed: (speed: ReplaySpeed) =>
      setHeld((current) => ({
        ...current,
        clock: setClockSpeed(current.clock, speed),
      })),
    skip: (direction: -1 | 1) =>
      setHeld((current) => ({
        ...current,
        clock: skipClock(current.clock, frames, direction),
      })),
    setFollow: (on: boolean) => setHeld((current) => ({ ...current, follow: on })),
  };
}
