import { type Silence, type TelemetryStore, toIsoUtc } from 'fleet-telematics-engine';

const PAGE = 10_000;

/**
 * The job port's `telemetry.silences`: for each ident, every gap of at least
 * `atLeastS` seconds between two consecutive messages from its date onwards,
 * oldest first. An ident without a gap is left out of the map.
 */
export async function findSilences(
  telemetry: Pick<TelemetryStore, 'getRange'>,
  after: Map<string, Date>,
  atLeastS: number
): Promise<Map<string, Silence[]>> {
  const now = new Date();
  const found = new Map<string, Silence[]>();
  for (const [ident, from] of after) {
    const gaps: Silence[] = [];
    let previous: Date | null = null;
    let cursor = from;
    // `getRange` stops at its limit, so the range is read a page at a time
    // from the last timestamp it returned; its bounds are inclusive, so that
    // row comes back once more and is skipped as not later than `previous`.
    for (;;) {
      const page = await telemetry.getRange(ident, cursor, now, PAGE);
      for (const row of page) {
        const at = new Date(toIsoUtc(row.timestamp));
        if (previous && at > previous && at.getTime() - previous.getTime() >= atLeastS * 1000) {
          gaps.push({ begin: previous, end: at });
        }
        if (!previous || at > previous) previous = at;
      }
      // A full page of one timestamp would read the same page forever.
      if (page.length < PAGE || !previous || previous.getTime() <= cursor.getTime()) break;
      cursor = previous;
    }
    if (gaps.length > 0) found.set(ident, gaps);
  }
  return found;
}
