import type { TelemetryRow, TelemetryStore } from 'fleet-telematics-engine';
import { describe, expect, it } from 'vitest';
import { findSilences } from '../telemetrySilences.js';

const T0 = Date.parse('2026-08-26T10:00:00.000Z');

/** One message per offset from T0, answered as both stores do: inclusive bounds, ascending, capped. */
function storeOf(seconds: number[]): Pick<TelemetryStore, 'getRange'> {
  const rows = seconds.map((s) => ({
    ident: 'dev-1',
    timestamp: new Date(T0 + s * 1000).toISOString(),
  }));
  return {
    async getRange(ident, from, to, limit = 10_000) {
      return rows
        .filter((r) => {
          const at = Date.parse(r.timestamp);
          return r.ident === ident && at >= from.getTime() && at <= to.getTime();
        })
        .slice(0, limit) as unknown as TelemetryRow[];
    },
  };
}

function silences(seconds: number[], fromS: number, atLeastS: number) {
  return findSilences(
    storeOf(seconds),
    new Map([['dev-1', new Date(T0 + fromS * 1000)]]),
    atLeastS
  );
}

const offsets = (gaps: Array<{ begin: Date; end: Date }> | undefined) =>
  (gaps ?? []).map((g) => [(g.begin.getTime() - T0) / 1000, (g.end.getTime() - T0) / 1000]);

describe('findSilences', () => {
  it('returns each gap at or over the threshold, from the message before to the one after', async () => {
    const found = await silences([0, 10, 1000, 1010, 1300, 3000], 0, 900);
    expect(offsets(found.get('dev-1'))).toEqual([
      [10, 1000],
      [1300, 3000],
    ]);
  });

  it('reads past the first page of messages', async () => {
    const seconds = Array.from({ length: 25_000 }, (_, i) => i);
    seconds.push(25_000 + 1000);
    const found = await silences(seconds, 0, 900);
    expect(offsets(found.get('dev-1'))).toEqual([[24_999, 26_000]]);
  });

  it('starts from the given date and leaves an ident without gaps out', async () => {
    expect(offsets((await silences([0, 2000, 2010], 2000, 900)).get('dev-1'))).toEqual([]);
    expect((await silences([0, 10], 0, 900)).has('dev-1')).toBe(false);
  });
});
