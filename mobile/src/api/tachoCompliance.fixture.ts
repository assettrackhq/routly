// One driver's indicative compliance for the hosted fixture: infringements across the three
// severity bands, covered days with every activity total and gaps that are never a rest.
import type { FixtureRead, FixtureResponse } from './fixtures';
import type { TachoCompliance } from './schema';

export const TACHO_COMPLIANCE: TachoCompliance = {
  driverId: 'fixture-driver-2',
  from: '2026-12-01',
  to: '2026-12-28',
  timeZone: 'Europe/Madrid',
  files: 2,
  infringements: [
    {
      rule: 'continuous_driving',
      severity: 'serious',
      start: '2026-12-10T08:00:00.000Z',
      end: '2026-12-10T12:45:00.000Z',
      measuredMinutes: 285,
      limitMinutes: 270,
      message: 'Drove 4 h 45 min without a 45-minute break.',
    },
    {
      rule: 'daily_driving',
      severity: 'very_serious',
      start: '2026-12-12T05:00:00.000Z',
      end: '2026-12-12T17:15:00.000Z',
      measuredMinutes: 735,
      limitMinutes: 540,
      message: 'Drove 12 h 15 min in one day.',
    },
    {
      rule: 'daily_rest',
      severity: 'minor',
      start: '2026-12-14T20:00:00.000Z',
      end: '2026-12-15T05:00:00.000Z',
      measuredMinutes: 540,
      limitMinutes: 660,
      message: 'Daily rest of 9 h instead of 11 h.',
    },
  ],
  days: [
    {
      date: '2026-12-10',
      driving: 465,
      work: 30,
      availability: 15,
      rest: 540,
      unknown: 390,
    },
    {
      date: '2026-12-11',
      driving: 120,
      work: 0,
      availability: 15,
      rest: 600,
      unknown: 705,
    },
  ],
  gaps: [
    { from: '2026-12-03', to: '2026-12-03' },
    { from: '2026-12-20', to: '2026-12-22' },
  ],
};

export const TACHO_COMPLIANCE_QUERY = [
  ['from', TACHO_COMPLIANCE.from],
  ['to', TACHO_COMPLIANCE.to],
] as const;

export const tachoComplianceReads: readonly FixtureRead[] = [
  {
    path: '/v1/tacho/drivers/{id}/compliance',
    params: { id: TACHO_COMPLIANCE.driverId },
    query: TACHO_COMPLIANCE_QUERY,
    answer: TACHO_COMPLIANCE,
  },
];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The screen chooses its window from today in the install's zone, so the fixture answers any
 * valid `from`/`to` pair for its driver and prints the requested period in the answer.
 */
export function tachoComplianceRead(url: URL): FixtureResponse | null {
  const match = /^\/v1\/tacho\/drivers\/([^/]+)\/compliance$/.exec(url.pathname);
  if (!match) return null;
  let driverId: string;
  try {
    driverId = decodeURIComponent(match[1] ?? '');
  } catch {
    return null;
  }
  if (driverId !== TACHO_COMPLIANCE.driverId) {
    return { status: 404, answer: { error: 'no such driver' } };
  }
  const entries = [...url.searchParams.entries()];
  if (entries.length !== 2 || entries.some(([name]) => name !== 'from' && name !== 'to')) {
    return null;
  }
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (!from || !to || !DAY.test(from) || !DAY.test(to) || from > to) return null;
  return {
    status: 200,
    answer: { ...TACHO_COMPLIANCE, driverId, from, to },
  };
}
