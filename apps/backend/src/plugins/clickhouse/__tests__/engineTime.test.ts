import { formatDateTimeUtc, toIsoUtc } from 'fleet-telematics-engine';
import { describe, expect, it } from 'vitest';

/**
 * The bug this exists to prevent.
 *
 * ClickHouse returns `2026-08-26 12:31:00.000` — the right instant, with
 * nothing saying which zone it is in. Sent to a client in that shape, it is
 * read as *local* time, so a position seconds old was shown as two hours stale
 * in Berlin and three in Dar es Salaam. In UTC it looked perfect, which is how
 * it survived being tested.
 *
 * The assertion that matters is the round trip: whatever we send to ClickHouse
 * has to come back describing the same instant.
 */
describe('toIsoUtc', () => {
  it('marks an unzoned ClickHouse timestamp as the UTC it actually is', () => {
    expect(toIsoUtc('2026-08-26 12:31:00.000')).toBe('2026-08-26T12:31:00.000Z');
  });

  it('round-trips a date sent to ClickHouse and read back', () => {
    const sent = new Date('2026-08-26T12:31:00.000Z');
    expect(toIsoUtc(formatDateTimeUtc(sent))).toBe(sent.toISOString());
  });

  it('leaves a timestamp that already carries a zone alone', () => {
    for (const already of ['2026-08-26T12:31:00.000Z', '2026-08-26T12:31:00+03:00']) {
      expect(toIsoUtc(already)).toBe(already);
    }
  });

  it('has nothing to say about an empty value', () => {
    expect(toIsoUtc('')).toBe('');
  });
});
