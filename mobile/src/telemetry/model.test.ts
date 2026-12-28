import { describe, expect, it, vi } from 'vitest';
import {
  TELEMETRY_DAY,
  TELEMETRY_DAYS,
  TELEMETRY_MESSAGES,
  TELEMETRY_SERIES,
  TELEMETRY_STRIP,
  TELEMETRY_TODAY,
  TELEMETRY_WINDOW,
  telemetryReads,
} from '@/api/telemetry.fixture';
import { LIMITS } from '@/config/limits';
import { dayStamp } from '@/lib/format';
import {
  daySpan,
  exportRows,
  mapPosition,
  messageMoment,
  narrowerWindows,
  newestFirst,
  positionNote,
  positionState,
  stripQuery,
  telemetryCsv,
  telemetryFilename,
  telemetryJson,
} from './model';

const messageAt = (timestamp: string) => {
  const found = TELEMETRY_MESSAGES.messages.find((one) => one.timestamp === timestamp);
  if (!found) throw new Error(`missing fixture message ${timestamp}`);
  return found;
};

const parseCsvLine = (line: string): string[] => {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let at = 0; at < line.length; at += 1) {
    const ch = line[at];
    if (quoted) {
      if (ch === '"' && line[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      cells.push(cell);
      cell = '';
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  return cells;
};

describe('raw telemetry windows', () => {
  it('uses the reader-zone local day as the exact inclusive from and to', () => {
    expect(daySpan(TELEMETRY_DAY, 'UTC')).toEqual(TELEMETRY_WINDOW);
    expect(daySpan('2026-03-29', 'Europe/Berlin')).toEqual({
      from: '2026-03-28T23:00:00.000Z',
      to: '2026-03-29T21:59:59.999Z',
    });
    expect(daySpan('2026-10-25', 'Europe/Berlin')).toEqual({
      from: '2026-10-24T22:00:00.000Z',
      to: '2026-10-25T22:59:59.999Z',
    });
  });

  it('asks the days route for the last local days ending today', () => {
    expect(stripQuery('2026-01-07', 'UTC', 3)).toEqual({
      from: '2026-01-05',
      to: '2026-01-07',
    });
  });

  it('pins the strip fixture clock to its fourteen-day query and every listed day', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-11T12:00:00.000Z'));
      const today = dayStamp(0, 'UTC');
      expect(today).toBe(TELEMETRY_TODAY);
      const query = stripQuery(today, 'UTC', LIMITS.telemetryDays);
      expect(query).toEqual({ from: '2025-12-29', to: '2026-01-11' });
      expect(TELEMETRY_STRIP).toEqual(query);
      const days = telemetryReads.find((read) => read.path === '/v1/vehicles/{id}/days');
      expect(days?.query).toEqual([
        ['from', query.from],
        ['to', query.to],
      ]);
      for (const day of TELEMETRY_DAYS.days) {
        expect(day.day >= query.from && day.day <= query.to, day.day).toBe(true);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('splits a window into two narrower halves with both edges included and no overlap', () => {
    const [first, second] = narrowerWindows(TELEMETRY_WINDOW);
    const from = Date.parse(TELEMETRY_WINDOW.from);
    const to = Date.parse(TELEMETRY_WINDOW.to);
    const middle = Math.floor((from + to) / 2);
    expect(first).toEqual({
      from: TELEMETRY_WINDOW.from,
      to: new Date(middle).toISOString(),
    });
    expect(second).toEqual({
      from: new Date(middle + 1).toISOString(),
      to: TELEMETRY_WINDOW.to,
    });
    expect(Date.parse(second.from)).toBe(Date.parse(first.to) + 1);
  });
});

describe('message order and position state', () => {
  it('keeps newest first by device time and preserves server order for equal instants', () => {
    const [first, second, third] = TELEMETRY_MESSAGES.messages;
    const ordered = newestFirst([third!, second!, first!]);
    expect(ordered.map((one) => one.timestamp)).toEqual([
      first!.timestamp,
      second!.timestamp,
      third!.timestamp,
    ]);
    const tied = [
      { ...first!, params: { ...first!.params, source: 'second' } },
      { ...first!, params: { ...first!.params, source: 'first' } },
    ];
    expect(newestFirst(tied).map((one) => one.params.source)).toEqual(['second', 'first']);
  });

  it('keeps invalid and no-fix messages in the list and never maps them', () => {
    const valid = messageAt('2026-01-07T10:00:05.900Z');
    const invalid = messageAt('2026-01-07T09:30:00.000Z');
    const noFix = messageAt('2026-01-07T09:15:00.000Z');
    const neither = messageAt('2026-01-07T08:45:00.000Z');
    const positionless = messageAt('2026-01-07T08:00:00.000Z');

    expect(positionState(valid)).toBe('fixed');
    expect(positionNote('fixed')).toBeNull();
    expect(mapPosition(valid)).toEqual({ latitude: 36.721, longitude: -4.421 });

    expect(positionState(invalid)).toBe('invalid');
    expect(positionNote('invalid')).toBe('Position not valid');
    expect(mapPosition(invalid)).toBeNull();

    expect(positionState(noFix)).toBe('no-fix');
    expect(positionNote('no-fix')).toBe('Device reported no fix');
    expect(mapPosition(noFix)).toBeNull();

    expect(positionState(neither)).toBe('fixed');
    expect(mapPosition(neither)).toEqual({ latitude: 36.715, longitude: -4.415 });

    expect(positionState(positionless)).toBe('none');
    expect(positionNote('none')).toBe('No position captured');
    expect(mapPosition(positionless)).toBeNull();
  });

  it('keeps both facts when the server marks invalid and the device reports no fix, whatever key order', () => {
    const position = {
      ...messageAt('2026-01-07T10:00:05.900Z').position!,
      latitude: 0,
      longitude: 0,
    };
    const both = { position, params: { 'position.valid': false, 'position.fix': false } };
    const reversed = { position, params: { 'position.fix': false, 'position.valid': false } };
    for (const message of [both, reversed]) {
      expect(positionState(message)).toBe('invalid-no-fix');
      expect(positionNote(positionState(message))).toContain('Position not valid');
      expect(positionNote(positionState(message))).toContain('Device reported no fix');
      expect(mapPosition(message)).toBeNull();
    }
  });

  it('places a late stored message at its device timestamp, not its server arrival', () => {
    const late = messageAt('2026-01-07T08:45:00.000Z');
    expect(late.receivedAt).toBe('2026-01-07T11:00:00.000Z');
    expect(messageMoment(late)).toBe(Date.parse('2026-01-07T08:45:00.000Z'));
  });
});

describe('telemetry export rows and file', () => {
  it('maps every fixture point to time, position, values, parameters and alarms', () => {
    const rows = exportRows(TELEMETRY_SERIES);
    expect(rows).toEqual(
      TELEMETRY_SERIES.points.map((point) => ({
        time: point.at,
        position: point.position,
        values: point.values,
        parameters: point.params,
        alarms: point.alarms,
      })),
    );
    expect(rows.some((row) => row.alarms.includes('overspeed'))).toBe(true);
  });

  it('writes CSV rows matching the fixture and JSON with the same fields', () => {
    const rows = exportRows(TELEMETRY_SERIES);
    const csv = telemetryCsv(rows);
    const lines = csv.trimEnd().split('\r\n');
    expect(lines[0]).toBe('time,position,values,parameters,alarms');
    expect(lines).toHaveLength(rows.length + 1);
    expect(lines.slice(1).map(parseCsvLine)).toEqual(
      rows.map((row) => [
        row.time,
        row.position ? `${row.position.latitude},${row.position.longitude}` : '',
        JSON.stringify(row.values),
        JSON.stringify(row.parameters),
        JSON.stringify(row.alarms),
      ]),
    );
    const parsed = JSON.parse(telemetryJson(rows));
    expect(parsed).toEqual(rows);
    expect(parsed[0].alarms).toEqual(['lateArrival']);
    expect(parsed[2].alarms).toEqual(['overspeed', 'harshBrake']);
    expect(parsed[2].parameters).toEqual(TELEMETRY_SERIES.points[2]!.params);
  });

  it('emits an alarm missing from the point instead of silently dropping it', () => {
    const [point] = TELEMETRY_SERIES.points;
    const missing = exportRows({ points: [{ ...point!, alarms: ['powerCut', 'lateArrival'] }] });
    const csv = telemetryCsv(missing).trimEnd().split('\r\n');
    expect(parseCsvLine(csv[1]!)[4]).toBe(JSON.stringify(['powerCut', 'lateArrival']));
    expect(JSON.parse(telemetryJson(missing))[0].alarms).toEqual(['powerCut', 'lateArrival']);
  });

  it('names a truncated file incomplete before the extension', () => {
    const incomplete = telemetryFilename('unit/7', TELEMETRY_WINDOW, 'csv', true);
    expect(incomplete).toMatch(/^telemetry-unit-7-20260107000000-20260107235959-incomplete\.csv$/);
    const complete = telemetryFilename('unit-7', TELEMETRY_WINDOW, 'json', false);
    expect(complete).toMatch(/^telemetry-unit-7-20260107000000-20260107235959\.json$/);
    expect(complete).not.toContain('incomplete');
  });
});
