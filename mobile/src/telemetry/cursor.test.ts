// Choosing a message moves the #489 replay cursor to that message's exact device-clock moment.
// These cases cover a device clock change, two messages within one second and a late stored one.
import { describe, expect, it } from 'vitest';
import type { TrackPoint } from '@/api/schema';
import { TELEMETRY_MESSAGES, TELEMETRY_WINDOW } from '@/api/telemetry.fixture';
import { framesOf, mapCursor, readingAt, restoreClock, savedAtMoment } from '@/trips/replay';
import { daySpan, messageMoment } from './model';

const windowOf = (() => {
  const span = daySpan('2026-01-07', 'UTC');
  return { from: Date.parse(span.from), to: Date.parse(span.to) };
})();

const point = (at: string, latitude: number, longitude: number): TrackPoint => ({
  at,
  position: { latitude, longitude, speed: 40 },
});

const message = (timestamp: string) => {
  const found = TELEMETRY_MESSAGES.messages.find((one) => one.timestamp === timestamp);
  if (!found) throw new Error(`missing fixture message ${timestamp}`);
  return found;
};

const cursorAt = (at: string, points: readonly TrackPoint[]) => {
  const saved = savedAtMoment('2026-01-07', null, at);
  const frames = framesOf(points, windowOf);
  const clock = restoreClock(windowOf, frames, saved);
  const reading = readingAt(points, windowOf, clock.at);
  return { clock, reading, cursor: mapCursor(reading) };
};

describe('message handoff to the replay cursor', () => {
  it('uses the exact device time after a clock change', () => {
    const early = message('2026-01-07T10:00:05.100Z');
    const late = message('2026-01-07T10:00:05.900Z');
    // The device clock moved backwards between two messages stored in arrival order.
    const points = [point(early.timestamp, 36.7205, -4.42), point(late.timestamp, 36.721, -4.421)];
    const chosen = cursorAt(early.timestamp, points);
    expect(chosen.clock).toMatchObject({ at: Date.parse(early.timestamp), playing: false });
    expect(chosen.reading.point?.at).toBe(early.timestamp);
    expect(chosen.cursor?.coordinate).toEqual([-4.42, 36.7205]);
  });

  it('distinguishes two messages in the same second down to the millisecond', () => {
    const first = message('2026-01-07T10:00:05.100Z');
    const second = message('2026-01-07T10:00:05.900Z');
    const points = [
      point(first.timestamp, first.position!.latitude, first.position!.longitude),
      point(second.timestamp, second.position!.latitude, second.position!.longitude),
    ];
    expect(first.timestamp.slice(0, 19)).toBe(second.timestamp.slice(0, 19));
    const firstAt = cursorAt(first.timestamp, points);
    const secondAt = cursorAt(second.timestamp, points);
    expect(firstAt.clock.at).toBe(Date.parse(first.timestamp));
    expect(secondAt.clock.at).toBe(Date.parse(second.timestamp));
    expect(firstAt.reading.point?.at).toBe(first.timestamp);
    expect(secondAt.reading.point?.at).toBe(second.timestamp);
    expect(firstAt.cursor?.coordinate).toEqual([-4.421, 36.7205]);
    expect(secondAt.cursor?.coordinate).toEqual([-4.421, 36.721]);
  });

  it('restores a late stored message at its timestamp rather than its arrival', () => {
    const late = message('2026-01-07T08:45:00.000Z');
    expect(messageMoment(late)).toBe(Date.parse(late.timestamp));
    const points = [
      point(late.timestamp, late.position!.latitude, late.position!.longitude),
      point('2026-01-07T11:00:00.000Z', 36.73, -4.43),
    ];
    const chosen = cursorAt(late.timestamp, points);
    expect(chosen.clock.at).toBe(Date.parse(late.timestamp));
    expect(chosen.clock.at).not.toBe(Date.parse(late.receivedAt!));
    expect(chosen.reading.point?.at).toBe(late.timestamp);
    expect(chosen.cursor?.coordinate).toEqual([-4.415, 36.715]);
  });

  it('keeps the remembered moment for an absent or malformed link', () => {
    const remembered = {
      day: '2026-01-07',
      at: Date.parse('2026-01-07T09:00:00.000Z'),
      speed: 2 as const,
      follow: true,
    };
    expect(savedAtMoment('2026-01-07', remembered, undefined)).toBe(remembered);
    expect(savedAtMoment('2026-01-07', remembered, 'not-a-time')).toBe(remembered);
    expect(savedAtMoment('2026-01-07', remembered, ['2026-01-07T08:45:00.000Z'])).toEqual({
      ...remembered,
      at: Date.parse('2026-01-07T08:45:00.000Z'),
    });
  });

  it('keeps the replay window inside the same local day', () => {
    expect(TELEMETRY_WINDOW).toEqual(daySpan('2026-01-07', 'UTC'));
  });
});
