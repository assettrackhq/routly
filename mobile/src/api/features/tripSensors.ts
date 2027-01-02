import type { FixtureReply, FixtureResponse } from '../fixtures';
import type {
  SensorSeries,
  SeriesPoint,
  SeriesSensor,
  Track,
  Trip,
  TripThread,
  Trips,
} from '../schema';

interface TripSpec {
  readonly unit: string;
  readonly id: string;
  readonly begin: string;
  readonly end: string;
  readonly distanceKm: number;
}

const TRIPS: readonly TripSpec[] = [
  {
    unit: 'fixture-1',
    id: 'fixture-1-trip-1',
    begin: '2026-12-24T08:00:00.000Z',
    end: '2026-12-24T08:40:00.000Z',
    distanceKm: 24.6,
  },
  {
    unit: 'fixture-2',
    id: 'fixture-2-trip-1',
    begin: '2026-12-24T09:00:00.000Z',
    end: '2026-12-24T09:30:00.000Z',
    distanceKm: 18.2,
  },
  {
    unit: 'fixture-3',
    id: 'fixture-3-trip-1',
    begin: '2026-12-24T10:00:00.000Z',
    end: '2026-12-24T10:20:00.000Z',
    distanceKm: 11.4,
  },
  {
    unit: 'fixture-3',
    id: 'fixture-3-trip-2',
    begin: '2026-12-24T11:00:00.000Z',
    end: '2026-12-24T11:20:00.000Z',
    distanceKm: 9.8,
  },
];

const FUEL: SeriesSensor = {
  key: 'fuel',
  label: 'Fuel level',
  unit: 'L',
  type: 'fuelLevel',
  icon: 'fuel',
  digital: false,
};

const IGNITION: SeriesSensor = {
  key: 'ignition',
  label: 'Ignition',
  unit: '',
  type: 'ignition',
  icon: 'key',
  digital: true,
};

const unitOffset = (unit: string): number => (Number(unit.slice(-1)) - 1) * 0.02;

const pointAt = (unit: string, minute: number) => ({
  latitude: 36.71 + unitOffset(unit) + minute * 0.0004,
  longitude: -4.5 + unitOffset(unit) + minute * 0.0006,
});

const toTrip = (spec: TripSpec): Trip => {
  const hours = (Date.parse(spec.end) - Date.parse(spec.begin)) / 3_600_000;
  return {
    id: spec.id,
    begin: spec.begin,
    end: spec.end,
    distanceKm: spec.distanceKm,
    maxSpeedKmh: 70,
    avgSpeedKmh: Math.round((spec.distanceKm / hours) * 10) / 10,
    idleMs: 120_000,
    startAddress: 'Alameda Principal, Malaga',
    endAddress: 'Paseo del Parque, Malaga',
    co2Kg: Math.round(spec.distanceKm * 0.12 * 10) / 10,
    purpose: 'business',
    note: null,
    driver: { id: 'fixture-driver-1', name: 'Evidence Driver' },
  };
};

const threadFor = (spec: TripSpec): TripThread => ({
  trip: { begin: spec.begin, end: spec.end, purpose: 'business' },
  thread: [],
  events: [],
});

const trackFor = (spec: TripSpec): Track => {
  const start = Date.parse(spec.begin);
  const end = Date.parse(spec.end);
  const points: Track['points'] = [];
  for (let at = start; at <= end; at += 60_000) {
    const minute = (at - start) / 60_000;
    points.push({
      at: new Date(at).toISOString(),
      position: { ...pointAt(spec.unit, minute), speed: 30 + ((minute * 7) % 41) },
    });
  }
  return { points };
};

const fixtureOneSeries = (begin: string, end: string): SensorSeries => {
  const start = Date.parse(begin);
  const finish = Date.parse(end);
  const total = (finish - start) / 60_000;
  const points: SeriesPoint[] = [];
  for (let at = start; at <= finish; at += 60_000) {
    const minute = (at - start) / 60_000;
    if (minute >= 18 && minute <= 28) continue;
    points.push({
      at: new Date(at).toISOString(),
      position: pointAt('fixture-1', minute),
      values: {
        fuel: Math.round((180 - (30 * minute) / total) * 10) / 10,
        ignition: minute <= 2 || minute >= total - 2 ? 0 : 1,
      },
      params: {},
      alarms: [],
    });
  }
  return { sensors: [FUEL, IGNITION], points };
};

const seriesFor = (unit: string, begin: string, end: string): FixtureResponse => {
  if (unit === 'fixture-3' && begin === '2026-12-24T11:00:00.000Z') {
    return { status: 500, answer: { error: 'Fixture sensor read failed' } };
  }
  if (unit === 'fixture-3') {
    return { status: 200, answer: { sensors: [], points: [] } satisfies SensorSeries };
  }
  if (unit === 'fixture-2') {
    return { status: 200, answer: { sensors: [FUEL], points: [] } satisfies SensorSeries };
  }
  return { status: 200, answer: fixtureOneSeries(begin, end) };
};

export const tripSensorsReply: FixtureReply = (url, init) => {
  const method = init?.method?.toUpperCase() ?? 'GET';
  if (method !== 'GET') return null;
  const prefix = '/v1/vehicles/';
  if (!url.pathname.startsWith(prefix)) return null;
  const rest = url.pathname.slice(prefix.length);
  const slash = rest.indexOf('/');
  if (slash < 0) return null;
  const unit = rest.slice(0, slash);
  const read = rest.slice(slash + 1);
  const specs = TRIPS.filter((spec) => spec.unit === unit);
  if (specs.length === 0) return null;
  if (read === 'trips') {
    const day = url.searchParams.get('day');
    const trips = specs
      .filter((spec) => day === null || spec.begin.startsWith(day))
      .map(toTrip);
    return { status: 200, answer: { trips } satisfies Trips };
  }
  if (read === 'trips/thread') {
    const begin = url.searchParams.get('begin');
    const spec = specs.find((trip) => trip.begin === begin);
    return spec ? { status: 200, answer: threadFor(spec) } : null;
  }
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const window =
    specs.find((spec) => spec.begin === from && spec.end === to) ??
    (from !== null &&
    to !== null &&
    Number.isFinite(Date.parse(from)) &&
    Number.isFinite(Date.parse(to))
      ? { unit, id: `${unit}-window`, begin: from, end: to, distanceKm: 1 }
      : undefined);
  if (!window) return null;
  if (read === 'track') return { status: 200, answer: trackFor(window) };
  if (read === 'sensors/series') return seriesFor(unit, window.begin, window.end);
  return null;
};
