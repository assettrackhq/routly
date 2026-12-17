import type { TelemetryRow } from 'fleet-telematics-engine';
import { toIsoUtc } from 'fleet-telematics-engine';
import type { IdentWindow } from '../devices/identWindows.js';

interface RangeReader {
  getRange(ident: string, from: Date, to: Date, limit: number): Promise<TelemetryRow[]>;
}

/**
 * Every stored row of a chunk `[from, to)` from the trackers in `windows`, oldest first, read a page of
 * `limit` rows at a time — a chunk is detected and replaced as a whole, so a
 * page cut short would replace the chunk's tail with nothing.
 *
 * Both drivers read `[from, to]` inclusive and hold one row per timestamp —
 * the primary key `(ident, timestamp)` on Postgres, `LIMIT 1 BY timestamp` on
 * ClickHouse — at millisecond precision. So the next page starts one
 * millisecond after the last row read: no row twice, none skipped.
 */
export async function readChunk(
  telemetry: RangeReader,
  windows: IdentWindow[],
  from: Date,
  to: Date,
  limit: number
): Promise<TelemetryRow[]> {
  const rows: TelemetryRow[] = [];
  // Each tracker answers for its own stretch, oldest first, so a swap inside
  // the chunk reads both and the rows stay in time order.
  for (const window of windows) {
    const start = window.from > from ? window.from : from;
    const end = window.to < to ? window.to : to;
    const last = new Date(end.getTime() - 1);
    let cursor = start;
    while (cursor <= last) {
      const page = await telemetry.getRange(window.ident, cursor, last, limit);
      rows.push(...page);
      if (page.length < limit) break;
      const lastRead = new Date(toIsoUtc(page[page.length - 1].timestamp)).getTime();
      cursor = new Date(lastRead + 1);
    }
  }
  return rows;
}
