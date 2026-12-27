import { describe, expect, it } from 'vitest';
import type { TrackPoint } from '@/api/schema';
import {
  addReplayUnit,
  atFraction,
  fractionAt,
  frameHoldMs,
  framesOf,
  mapCursor,
  pauseClock,
  playClock,
  REPLAY_SPEEDS,
  readingAt,
  replayUnits,
  restoreClock,
  seekClock,
  setClockSpeed,
  skipClock,
  startClock,
  stepClock,
  windowOfDay,
  windowOfTrip,
  windowRange,
} from './replay';

const at = (iso: string, latitude = 52.5, longitude = 13.4, speed = 42): TrackPoint => ({
  at: iso,
  position: { latitude, longitude, speed },
});

const WINDOW = {
  from: Date.parse('2026-03-29T09:00:00.000Z'),
  to: Date.parse('2026-03-29T12:00:00.000Z'),
};

describe('local-day and trip windows', () => {
  it('covers a spring-forward day of 23 hours and includes both ends', () => {
    expect(windowOfDay('2026-03-29', 'Europe/Berlin')).toEqual({
      from: Date.parse('2026-03-28T23:00:00.000Z'),
      to: Date.parse('2026-03-29T21:59:59.999Z'),
    });
  });

  it('covers a fall-back day of 25 hours and includes both ends', () => {
    expect(windowOfDay('2026-10-25', 'Europe/Berlin')).toEqual({
      from: Date.parse('2026-10-24T22:00:00.000Z'),
      to: Date.parse('2026-10-25T22:59:59.999Z'),
    });
  });

  it('names a local day that crosses midnight in UTC', () => {
    // Tokyo's 29 March begins on 28 March in UTC and ends on 29 March; Berlin's begins a day early
    // and ends the same UTC date. Neither is a UTC calendar date.
    expect(windowOfDay('2026-03-29', 'Asia/Tokyo')).toEqual({
      from: Date.parse('2026-03-28T15:00:00.000Z'),
      to: Date.parse('2026-03-29T14:59:59.999Z'),
    });
    expect(windowOfDay('2026-03-29', 'Europe/Berlin')).toEqual({
      from: Date.parse('2026-03-28T23:00:00.000Z'),
      to: Date.parse('2026-03-29T21:59:59.999Z'),
    });
    expect(windowOfDay('2026-03-29', 'UTC')).toEqual({
      from: Date.parse('2026-03-29T00:00:00.000Z'),
      to: Date.parse('2026-03-29T23:59:59.999Z'),
    });
  });

  it('shows which end is included: a point at either end belongs to the day, the next midnight does not', () => {
    const berlin = windowOfDay('2026-03-29', 'Europe/Berlin');
    const next = windowOfDay('2026-03-30', 'Europe/Berlin');
    const points = [
      at('2026-03-28T22:59:59.999Z'),
      at('2026-03-28T23:00:00.000Z'),
      at('2026-03-29T21:59:59.999Z'),
      at('2026-03-29T22:00:00.000Z'),
    ];
    const shown = (frames: ReturnType<typeof framesOf>) =>
      frames.flatMap((frame) => (frame.point ? [frame.point.at] : []));
    expect(shown(framesOf(points, berlin))).toEqual([
      '2026-03-28T23:00:00.000Z',
      '2026-03-29T21:59:59.999Z',
    ]);
    expect(shown(framesOf(points, next))).toEqual(['2026-03-29T22:00:00.000Z']);
    expect(windowRange(berlin, 'Europe/Berlin')).toBe(
      '00:00:00 – 23:59:59.999 · both ends included',
    );
  });

  it('takes a trip window from begin through end, both included', () => {
    const trip = { begin: '2026-03-29T10:00:00.000Z', end: '2026-03-29T10:30:00.000Z' };
    const window = windowOfTrip(trip);
    expect(window).toEqual({
      from: Date.parse(trip.begin),
      to: Date.parse(trip.end),
    });
    const points = [
      at('2026-03-29T09:59:59.999Z'),
      at('2026-03-29T10:00:00.000Z'),
      at('2026-03-29T10:30:00.000Z'),
      at('2026-03-29T10:30:00.001Z'),
    ];
    expect(
      framesOf(points, window).flatMap((frame) => (frame.point ? [frame.point.at] : [])),
    ).toEqual(['2026-03-29T10:00:00.000Z', '2026-03-29T10:30:00.000Z']);
  });
});

describe('cursor readings', () => {
  it('shows the time, position and speed of an exact returned point', () => {
    const point = at('2026-03-29T10:03:12.000Z', 52.51, 13.41, 37);
    const points = [point, at('2026-03-29T10:03:42.000Z', 52.52, 13.42, 44)];
    const reading = readingAt(points, WINDOW, Date.parse(point.at));
    expect(reading.point).toEqual(point);
    expect(reading.point?.position).toEqual({ latitude: 52.51, longitude: 13.41, speed: 37 });
    expect(reading.gap).toBe(false);
    expect(mapCursor(reading)).toEqual({ at: point.at, coordinate: [13.41, 52.51] });
  });

  it('says there is no reading between two points and invents no position', () => {
    const points = [at('2026-03-29T10:00:00.000Z'), at('2026-03-29T10:00:10.000Z')];
    const reading = readingAt(points, WINDOW, Date.parse('2026-03-29T10:00:05.000Z'));
    expect(reading.point).toBeNull();
    expect(reading.before?.at).toBe('2026-03-29T10:00:00.000Z');
    expect(reading.after?.at).toBe('2026-03-29T10:00:10.000Z');
    expect(reading.gap).toBe(false);
    expect(mapCursor(reading)).toBeNull();
  });

  it('names a silence longer than the gap threshold as a gap with no reading', () => {
    const points = [at('2026-03-29T10:00:00.000Z'), at('2026-03-29T11:00:00.000Z')];
    const reading = readingAt(points, WINDOW, Date.parse('2026-03-29T10:30:00.000Z'));
    expect(reading.point).toBeNull();
    expect(reading.gap).toBe(true);
    expect(mapCursor(reading)).toBeNull();
  });

  it('handles a single returned point: a reading at its own time and nothing elsewhere', () => {
    const point = at('2026-03-29T10:00:00.000Z', 52.5, 13.4, 0);
    const points = [point];
    expect(readingAt(points, WINDOW, Date.parse(point.at)).point).toEqual(point);
    const before = readingAt(points, WINDOW, Date.parse('2026-03-29T09:30:00.000Z'));
    expect(before).toMatchObject({ point: null, before: null, after: point, gap: true });
    const after = readingAt(points, WINDOW, Date.parse('2026-03-29T11:30:00.000Z'));
    expect(after).toMatchObject({ point: null, before: point, after: null, gap: true });
    expect(mapCursor(before)).toBeNull();
    expect(mapCursor(after)).toBeNull();
  });

  it('handles an empty day: no reading at any moment and nothing to play', () => {
    const reading = readingAt([], WINDOW, WINDOW.from);
    expect(reading).toMatchObject({ point: null, before: null, after: null, gap: true });
    expect(mapCursor(reading)).toBeNull();
    const frames = framesOf([], WINDOW);
    expect(frames).toEqual([]);
    const clock = startClock(frames, WINDOW);
    expect(clock).toEqual({ at: WINDOW.from, playing: false, speed: 1 });
    expect(playClock(clock, frames)).toEqual(clock);
    expect(stepClock(clock, frames)).toEqual(clock);
  });

  it('chooses the last returned point when several share one instant, never a blend of them', () => {
    const first = at('2026-03-29T10:00:00.000Z', 52.5, 13.4, 10);
    const last = at('2026-03-29T10:00:00.000Z', 52.6, 13.5, 80);
    const reading = readingAt([first, last], WINDOW, Date.parse(first.at));
    expect(reading.point).toEqual(last);
    expect(reading.point?.position).toEqual({ latitude: 52.6, longitude: 13.5, speed: 80 });
    expect(mapCursor(reading)).toEqual({ at: last.at, coordinate: [13.5, 52.6] });
    const frames = framesOf([first, last], WINDOW);
    expect(frames.filter((frame) => frame.kind === 'point')).toEqual([
      { at: Date.parse(last.at), kind: 'point', point: last },
    ]);
  });
});

describe('playback frames', () => {
  it('puts one gap frame in the middle of each long silence between returned points', () => {
    const points = [
      at('2026-03-29T10:00:00.000Z'),
      at('2026-03-29T10:30:00.000Z'),
      at('2026-03-29T11:00:00.000Z'),
    ];
    const frames = framesOf(points, WINDOW);
    expect(frames.map((frame) => [frame.kind, new Date(frame.at).toISOString()])).toEqual([
      ['point', '2026-03-29T10:00:00.000Z'],
      ['gap', '2026-03-29T10:15:00.000Z'],
      ['point', '2026-03-29T10:30:00.000Z'],
      ['gap', '2026-03-29T10:45:00.000Z'],
      ['point', '2026-03-29T11:00:00.000Z'],
    ]);
    for (const frame of frames.filter((candidate) => candidate.kind === 'gap')) {
      const reading = readingAt(points, WINDOW, frame.at);
      expect(reading.point).toBeNull();
      expect(reading.gap).toBe(true);
      expect(frame.point).toBeNull();
    }
  });

  it('adds no gap frame between close points, and plays a single returned point alone', () => {
    const close = [at('2026-03-29T10:00:00.000Z'), at('2026-03-29T10:00:10.000Z')];
    expect(framesOf(close, WINDOW).map((frame) => frame.kind)).toEqual(['point', 'point']);
    const single = framesOf([at('2026-03-29T10:00:00.000Z')], WINDOW);
    expect(single.map((frame) => frame.kind)).toEqual(['point']);
    expect(single).toHaveLength(1);
  });
});

describe('the clock', () => {
  const points = [
    at('2026-03-29T10:00:00.000Z'),
    at('2026-03-29T10:00:30.000Z'),
    at('2026-03-29T11:00:00.000Z'),
  ];
  const frames = framesOf(points, WINDOW);
  const start = startClock(frames, WINDOW);

  it('starts paused at the first returned point and plays through the frames to a stop at the end', () => {
    expect(start).toEqual({
      at: Date.parse('2026-03-29T10:00:00.000Z'),
      playing: false,
      speed: 1,
    });
    let clock = playClock(start, frames);
    expect(clock.playing).toBe(true);
    expect(clock.at).toBe(frames[0]!.at);
    const visited: string[] = [];
    while (clock.playing) {
      visited.push(new Date(clock.at).toISOString());
      clock = stepClock(clock, frames);
    }
    expect(visited).toEqual([
      '2026-03-29T10:00:00.000Z',
      '2026-03-29T10:00:30.000Z',
      '2026-03-29T10:30:15.000Z',
      '2026-03-29T11:00:00.000Z',
    ]);
    expect(clock.playing).toBe(false);
    expect(clock.at).toBe(frames.at(-1)!.at);
  });

  it('holds each frame for the chosen speed: 2× is half the wall time of 1×', () => {
    expect(REPLAY_SPEEDS).toEqual([1, 2]);
    expect(frameHoldMs(1)).toBe(2 * frameHoldMs(2));
    expect(frameHoldMs(1)).toBeGreaterThan(0);
    expect(setClockSpeed(start, 2)).toMatchObject({ speed: 2 });
    expect(setClockSpeed(start, 1)).toBe(start);
  });

  it('seeks inside the window, pauses, and snaps to the next frame when play starts between readings', () => {
    const mid = Date.parse('2026-03-29T10:00:15.000Z');
    const playing = { ...start, at: Date.parse('2026-03-29T10:00:00.000Z'), playing: true };
    const sought = seekClock(playing, WINDOW, mid);
    expect(sought).toMatchObject({ at: mid, playing: false });
    expect(readingAt(points, WINDOW, sought.at).point).toBeNull();
    expect(playClock(sought, frames)).toMatchObject({
      at: Date.parse('2026-03-29T10:00:30.000Z'),
      playing: true,
    });
    expect(seekClock(start, WINDOW, WINDOW.from - 1_000).at).toBe(WINDOW.from);
    expect(seekClock(start, WINDOW, WINDOW.to + 1_000).at).toBe(WINDOW.to);
    expect(pauseClock(playing)).toMatchObject({ playing: false });
  });

  it('replays from the first frame when play is pressed at the end', () => {
    const ended = { ...start, at: frames.at(-1)!.at };
    expect(playClock(ended, frames)).toMatchObject({ at: frames[0]!.at, playing: true });
  });

  it('steps to the previous or next frame and pauses', () => {
    const onSecond = { ...start, at: frames[2]!.at, playing: true };
    expect(skipClock(onSecond, frames, 1)).toMatchObject({
      at: frames[3]!.at,
      playing: false,
    });
    expect(skipClock(onSecond, frames, -1)).toMatchObject({
      at: frames[1]!.at,
      playing: false,
    });
    expect(skipClock(start, frames, -1)).toMatchObject({ at: start.at, playing: false });
  });

  it('maps a moment to a fraction of the window and back', () => {
    expect(fractionAt(WINDOW, WINDOW.from)).toBe(0);
    expect(fractionAt(WINDOW, WINDOW.to)).toBe(1);
    expect(fractionAt(WINDOW, WINDOW.from - 1)).toBe(0);
    expect(atFraction(WINDOW, 0)).toBe(WINDOW.from);
    expect(atFraction(WINDOW, 1)).toBe(WINDOW.to);
    expect(atFraction(WINDOW, 0.5)).toBe(Math.round((WINDOW.from + WINDOW.to) / 2));
    expect(fractionAt(WINDOW, atFraction(WINDOW, 0.25))).toBeCloseTo(0.25, 5);
  });
});

describe('restoring a replay', () => {
  const points = [at('2026-03-29T10:00:00.000Z'), at('2026-03-29T10:30:00.000Z')];
  const frames = framesOf(points, WINDOW);

  it('restores the time and speed paused, clamped to the window, and starts at the first frame unsaved', () => {
    expect(
      restoreClock(WINDOW, frames, { at: Date.parse('2026-03-29T10:30:00.000Z'), speed: 2 }),
    ).toEqual({
      at: Date.parse('2026-03-29T10:30:00.000Z'),
      playing: false,
      speed: 2,
    });
    expect(restoreClock(WINDOW, frames, { at: WINDOW.from - 5_000, speed: 1 }).at).toBe(
      WINDOW.from,
    );
    expect(restoreClock(WINDOW, frames, { at: WINDOW.to + 5_000, speed: 1 }).at).toBe(WINDOW.to);
    expect(restoreClock(WINDOW, frames, null)).toEqual({
      at: frames[0]!.at,
      playing: false,
      speed: 1,
    });
    // A restored moment with no returned point shows no reading: never the point from before.
    const reading = readingAt(points, WINDOW, Date.parse('2026-03-29T10:15:00.000Z'));
    expect(reading.point).toBeNull();
    expect(mapCursor(reading)).toBeNull();
  });
});

describe('several units on one clock', () => {
  const window = WINDOW;
  const moment = Date.parse('2026-03-29T10:00:00.000Z');
  const one = at('2026-03-29T10:00:00.000Z', 52.5, 13.4, 20);
  const two = at('2026-03-29T10:00:00.000Z', 52.6, 13.5, 30);

  it('reads every unit at the clock moment and names the unit that could not be read', () => {
    const readings = replayUnits(
      [
        { id: 'unit-1', name: 'Van one', points: [one] },
        { id: 'unit-2', name: 'Van two', points: [], error: 'Track is offline' },
        { id: 'unit-3', points: [two] },
      ],
      window,
      moment,
    );
    expect(readings.map((unit) => [unit.name, unit.error])).toEqual([
      ['Van one', null],
      ['Van two', 'Track is offline'],
      ['unit-3', null],
    ]);
    expect(readings[0]?.cursor).toEqual({ at: one.at, coordinate: [13.4, 52.5] });
    expect(readings[1]?.reading).toBeNull();
    expect(readings[1]?.cursor).toBeNull();
    expect(readings[2]?.cursor).toEqual({ at: two.at, coordinate: [13.5, 52.6] });
  });

  it('accepts units up to the stated limit and refuses a further one with the reason', () => {
    const first = addReplayUnit([], 'unit-1');
    expect(first).toEqual({ ids: ['unit-1'], refused: null });
    expect(addReplayUnit(first.ids, 'unit-1')).toEqual({ ids: ['unit-1'], refused: null });
    const full = addReplayUnit(['unit-1', 'unit-2'], 'unit-3', 3);
    expect(full).toEqual({ ids: ['unit-1', 'unit-2', 'unit-3'], refused: null });
    const past = addReplayUnit(full.ids, 'unit-4', 3);
    expect(past.ids).toEqual(['unit-1', 'unit-2', 'unit-3']);
    expect(past.refused).toContain('at most 3 units');
    expect(past.refused).toContain('Remove one');
    expect(addReplayUnit(['unit-1'], 'unit-2').refused).toBeNull();
  });
});
