// A track replayed on one clock: which returned point the cursor shows at a moment, and never a
// position between points. A window includes both ends, as GET /v1/vehicles/{id}/track takes
// `from` and `to` (the server reads `>= from AND <= to`); the local day ends at the millisecond
// before the next local midnight.
import type { TrackPoint, Trip } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { dayWindow, timeSeconds } from '@/lib/readerTime';
import type { ReplayCursor } from '@/map';

/** A stretch of the record in epoch milliseconds. Both ends are included. */
export interface ReplayWindow {
  from: number;
  to: number;
}

/** The reader's local day: its first millisecond through its last. */
export const windowOfDay = (day: string, zone?: string): ReplayWindow => {
  const span = dayWindow(day, zone);
  return { from: Date.parse(span.from), to: Date.parse(span.to) };
};

/** A chosen trip: its begin and end included. */
export const windowOfTrip = (trip: Pick<Trip, 'begin' | 'end'>): ReplayWindow => ({
  from: Date.parse(trip.begin),
  to: Date.parse(trip.end),
});

const instantOf = (point: TrackPoint): number => Date.parse(point.at);

/**
 * Returned points inside the window, oldest first and both ends included. Equal instants keep the
 * order the server returned them in; a malformed timestamp belongs to no moment and is left out.
 */
export function pointsIn<T extends { at: string }>(
  points: readonly T[],
  window: ReplayWindow,
): T[] {
  return points
    .map((point, order) => ({ point, order, at: Date.parse(point.at) }))
    .filter(({ at }) => Number.isFinite(at) && at >= window.from && at <= window.to)
    .sort((one, other) => one.at - other.at || one.order - other.order)
    .map(({ point }) => point);
}

/** What the replay cursor knows at one moment. */
export interface ReplayReading {
  /** The moment asked for, epoch milliseconds. */
  at: number;
  /**
   * The exact returned point at `at`, or null. When several returned points share the instant the
   * last returned one is shown; the cursor never averages them or invents a position between them.
   */
  point: TrackPoint | null;
  /** The last returned point before `at`, if any. */
  before: TrackPoint | null;
  /** The first returned point after `at`, if any. */
  after: TrackPoint | null;
  /** No point at `at`, and the silence around it is longer than the gap threshold. */
  gap: boolean;
}

/** The reading at a moment from points already ordered by `pointsIn`. */
export function readingOf(
  ordered: readonly TrackPoint[],
  window: ReplayWindow,
  at: number,
  gapMs = LIMITS.replayGapMs,
): ReplayReading {
  let point: TrackPoint | null = null;
  let before: TrackPoint | null = null;
  let after: TrackPoint | null = null;
  for (const candidate of ordered) {
    const when = instantOf(candidate);
    if (when < at) before = candidate;
    else if (when > at) {
      after = candidate;
      break;
    } else point = candidate;
  }
  const previous = before ? instantOf(before) : window.from;
  const next = after ? instantOf(after) : window.to;
  return { at, point, before, after, gap: point === null && next - previous > gapMs };
}

/** The reading at a moment in the window; between points and in a gap it is no reading. */
export function readingAt(
  points: readonly TrackPoint[],
  window: ReplayWindow,
  at: number,
  gapMs = LIMITS.replayGapMs,
): ReplayReading {
  return readingOf(pointsIn(points, window), window, at, gapMs);
}

/** The map port's cursor for a reading: an exact returned point, or null when there is none. */
export const mapCursor = (reading: ReplayReading): ReplayCursor | null =>
  reading.point === null
    ? null
    : {
        at: reading.point.at,
        coordinate: [reading.point.position.longitude, reading.point.position.latitude],
      };

/** One moment playback holds: an exact returned point, or the middle of a silence. */
export interface ReplayFrame {
  at: number;
  kind: 'point' | 'gap';
  /** The returned point on a `point` frame; null on a `gap` frame. */
  point: TrackPoint | null;
}

/**
 * What playback visits: each returned instant (equal instants share the cursor's last-returned
 * point) and one gap frame in the middle of every silence longer than `gapMs` between consecutive
 * instants. The day's silent start and end are seeking territory, not playback: a window with no
 * returned point has no frames and there is nothing to play back.
 */
export function framesOf(
  points: readonly TrackPoint[],
  window: ReplayWindow,
  gapMs = LIMITS.replayGapMs,
): ReplayFrame[] {
  const ordered = pointsIn(points, window);
  if (ordered.length === 0) return [];
  const instants: Array<{ at: number; point: TrackPoint }> = [];
  for (const point of ordered) {
    const at = instantOf(point);
    const last = instants.at(-1);
    if (last && last.at === at) last.point = point;
    else instants.push({ at, point });
  }
  const frames: ReplayFrame[] = [];
  for (const [index, mark] of instants.entries()) {
    frames.push({ at: mark.at, kind: 'point', point: mark.point });
    const next = instants[index + 1];
    if (next && next.at - mark.at > gapMs) {
      frames.push({ at: Math.floor((mark.at + next.at) / 2), kind: 'gap', point: null });
    }
  }
  return frames;
}

/** 1× or 2×; 2× holds each frame half as long. */
export type ReplaySpeed = 1 | 2;
export const REPLAY_SPEEDS: readonly ReplaySpeed[] = [1, 2];

export interface ReplayClock {
  /** The moment the cursor is at, epoch milliseconds. */
  at: number;
  playing: boolean;
  speed: ReplaySpeed;
}

/** Wall time one frame stays on the clock at a speed. */
export const frameHoldMs = (speed: ReplaySpeed): number => Math.round(LIMITS.replayHoldMs / speed);

/** Paused at `at` (the first frame's moment by default), so nothing plays before a person asks. */
export const startClock = (
  frames: readonly ReplayFrame[],
  window: ReplayWindow,
  at = frames[0]?.at ?? window.from,
  speed: ReplaySpeed = 1,
): ReplayClock => ({ at, playing: false, speed });

export const pauseClock = (clock: ReplayClock): ReplayClock =>
  clock.playing ? { ...clock, playing: false } : clock;

export const setClockSpeed = (clock: ReplayClock, speed: ReplaySpeed): ReplayClock =>
  clock.speed === speed ? clock : { ...clock, speed };

/** Index of the frame exactly at `at`, or -1. */
const frameAt = (frames: readonly ReplayFrame[], at: number): number =>
  frames.findIndex((frame) => frame.at === at);

/** Index of the first frame after `at`, or -1 at the end. */
const frameAfter = (frames: readonly ReplayFrame[], at: number): number =>
  frames.findIndex((frame) => frame.at > at);

/** Index of the last frame before `at`, or -1 before the first. */
const frameBefore = (frames: readonly ReplayFrame[], at: number): number => {
  let found = -1;
  for (const [index, frame] of frames.entries()) {
    if (frame.at >= at) break;
    found = index;
  }
  return found;
};

/**
 * Starts playback: from the first frame after the cursor when it sits between readings, from the
 * start again when it sits at the end. With no frames there is nothing to play.
 */
export function playClock(clock: ReplayClock, frames: readonly ReplayFrame[]): ReplayClock {
  if (frames.length === 0) return clock;
  const last = frames.at(-1)!;
  const first = frames[0]!;
  if (clock.at >= last.at) return { ...clock, at: first.at, playing: true };
  if (frameAt(frames, clock.at) !== -1) return { ...clock, playing: true };
  const next = frameAfter(frames, clock.at);
  return { ...clock, at: next === -1 ? first.at : frames[next]!.at, playing: true };
}

/** One playback step: the next frame, and the clock stops at the last one. */
export function stepClock(clock: ReplayClock, frames: readonly ReplayFrame[]): ReplayClock {
  const next = frameAfter(frames, clock.at);
  if (next === -1) return { ...clock, playing: false };
  return { ...clock, at: frames[next]!.at };
}

/** Moves the cursor to a moment inside the window and pauses playback. */
export function seekClock(clock: ReplayClock, window: ReplayWindow, at: number): ReplayClock {
  const clamped = Math.min(Math.max(at, window.from), window.to);
  return { ...clock, at: Math.round(clamped), playing: false };
}

/** Jumps to the previous or next frame (a returned point or a gap) and pauses. */
export function skipClock(
  clock: ReplayClock,
  frames: readonly ReplayFrame[],
  direction: -1 | 1,
): ReplayClock {
  if (frames.length === 0) return clock;
  const index = direction === 1 ? frameAfter(frames, clock.at) : frameBefore(frames, clock.at);
  if (index === -1) return { ...clock, playing: false };
  return { ...clock, at: frames[index]!.at, playing: false };
}

/** Where `at` sits in the window, 0 at the first included millisecond and 1 at the last. */
export const fractionAt = (window: ReplayWindow, at: number): number => {
  const span = window.to - window.from;
  if (span <= 0) return 0;
  return Math.min(Math.max((at - window.from) / span, 0), 1);
};

/** The moment at a fraction of the window, rounded to the millisecond and clamped. */
export const atFraction = (window: ReplayWindow, fraction: number): number => {
  const clamped = Math.min(Math.max(fraction, 0), 1);
  return Math.round(window.from + clamped * (window.to - window.from));
};

const momentText = (ms: number, zone?: string): string => {
  const text = timeSeconds(new Date(ms).toISOString(), zone);
  const millis = ((ms % 1_000) + 1_000) % 1_000;
  return millis === 0 ? text : `${text}.${String(millis).padStart(3, '0')}`;
};

/** The window as text, saying that both ends are included as the track route takes them. */
export const windowRange = (window: ReplayWindow, zone?: string): string =>
  `${momentText(window.from, zone)} – ${momentText(window.to, zone)} · both ends included`;

/** The replay state a screen remembers while a person is away from it. */
export interface SavedReplay {
  day: string;
  /** Epoch milliseconds. */
  at: number;
  speed: ReplaySpeed;
  follow: boolean;
}

/** Paused at the saved moment and speed, clamped to the window; an unsaved replay starts at its first frame. */
export function restoreClock(
  window: ReplayWindow,
  frames: readonly ReplayFrame[],
  saved?: Pick<SavedReplay, 'at' | 'speed'> | null,
): ReplayClock {
  const speed: ReplaySpeed = saved?.speed === 2 ? 2 : 1;
  const savedAt = saved?.at;
  const at =
    typeof savedAt === 'number' && Number.isFinite(savedAt)
      ? Math.min(Math.max(Math.round(savedAt), window.from), window.to)
      : (frames[0]?.at ?? window.from);
  return { at, playing: false, speed };
}

/**
 * A message link overrides the remembered replay with its exact device-clock moment; an absent or
 * malformed link keeps the remembered state. Two messages in one second stay distinct to the
 * millisecond, and a message stored late sits at when the device took it, not when it arrived.
 */
export function savedAtMoment(
  day: string,
  saved: SavedReplay | null,
  at: string | string[] | undefined,
): SavedReplay | null {
  const value = typeof at === 'string' ? at : Array.isArray(at) ? (at[0] ?? null) : null;
  const moment = value === null ? Number.NaN : Date.parse(value);
  if (!Number.isFinite(moment)) return saved;
  return {
    day,
    at: moment,
    speed: saved?.speed ?? 1,
    follow: saved?.follow ?? false,
  };
}

/** One unit on a shared replay clock: its returned points, or why it could not be read. */
export interface ReplayUnit {
  id: string;
  name?: string;
  points?: readonly TrackPoint[] | null;
  error?: string | null;
}

export interface ReplayUnitReading {
  id: string;
  name: string;
  /** Null when the unit could not be read. */
  reading: ReplayReading | null;
  cursor: ReplayCursor | null;
  error: string | null;
}

/** Every unit's reading at one moment: a failed unit is named while the others still replay. */
export function replayUnits(
  units: readonly ReplayUnit[],
  window: ReplayWindow,
  at: number,
  gapMs = LIMITS.replayGapMs,
): ReplayUnitReading[] {
  return units.map((unit) => {
    const name = unit.name ?? unit.id;
    if (unit.error) {
      return { id: unit.id, name, reading: null, cursor: null, error: unit.error };
    }
    const reading = readingAt(unit.points ?? [], window, at, gapMs);
    return { id: unit.id, name, reading, cursor: mapCursor(reading), error: null };
  });
}

/** Adds a unit up to the limit; past it the refusal names the limit and asks for a removal. */
export function addReplayUnit(
  ids: readonly string[],
  id: string,
  limit = LIMITS.replayUnits,
): { ids: string[]; refused: string | null } {
  if (ids.includes(id)) return { ids: [...ids], refused: null };
  if (ids.length >= limit) {
    return {
      ids: [...ids],
      refused: `The replay holds at most ${limit} units on one clock. Remove one before adding another.`,
    };
  }
  return { ids: [...ids, id], refused: null };
}
