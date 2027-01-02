// Raw telemetry for the features fixture: the day strip, the raw messages and the unthinned
// export series for unit 2, plus the day's track points so a message handoff lands on its time.
import type { FixtureReply } from '../fixtures';
import type {
  DayCounts,
  Message,
  MessagePosition,
  Messages,
  SensorSeries,
  SeriesPoint,
  SeriesSensor,
  Track,
  TrackPoint,
} from '../schema';

const UNIT = 'fixture-2';
const DAY = '2026-12-24';
const FULL_FROM = `${DAY}T00:00:00.000Z`;
const FULL_TO = `${DAY}T23:59:59.999Z`;
const POSITION: MessagePosition = {
  latitude: 36.721,
  longitude: -4.421,
  altitude: 32,
  speed: 48.5,
  direction: 120,
  satellites: 9,
};

const MESSAGES: readonly Message[] = [
  {
    timestamp: '2026-12-24T10:05:30.900Z',
    receivedAt: '2026-12-24T10:05:31.000Z',
    kind: 'live',
    position: { ...POSITION },
    alarms: ['overspeed', 'harshBrake'],
    params: { 'position.valid': true, 'position.fix': true, 'jt808.alarm': 1024, source: 'live' },
    sensors: { 'fuel-1': 42.5, ignition: 1 },
  },
  {
    timestamp: '2026-12-24T10:05:30.100Z',
    receivedAt: '2026-12-24T10:05:30.500Z',
    kind: 'stored',
    position: { ...POSITION, latitude: 36.7205, speed: 46.2 },
    alarms: [],
    params: { 'position.valid': true, 'position.fix': true, 'jt808.alarm': 0 },
    sensors: { 'fuel-1': 42.4, ignition: 1 },
  },
  {
    timestamp: '2026-12-24T09:30:00.000Z',
    receivedAt: '2026-12-24T09:30:01.000Z',
    kind: 'stored',
    position: { ...POSITION, latitude: 36.719, longitude: -4.419 },
    alarms: ['powerCut'],
    params: { 'position.valid': false, 'position.fix': true, 'jt808.alarm': 8 },
    sensors: { 'fuel-1': 42.1, ignition: 1 },
  },
  {
    timestamp: '2026-12-24T09:15:00.000Z',
    receivedAt: '2026-12-24T09:15:01.000Z',
    kind: 'stored',
    position: {
      latitude: 0,
      longitude: 0,
      altitude: 0,
      speed: 0,
      direction: 0,
      satellites: null,
    },
    alarms: [],
    params: { 'position.valid': true, 'position.fix': false },
    sensors: { 'fuel-1': 42, ignition: 1 },
  },
  {
    timestamp: '2026-12-24T08:45:00.000Z',
    receivedAt: '2026-12-24T11:00:00.000Z',
    kind: 'batch',
    position: {
      ...POSITION,
      latitude: 36.715,
      longitude: -4.415,
      altitude: 20,
      speed: 22,
      direction: 10,
      satellites: 7,
    },
    alarms: ['lateArrival'],
    params: { 'custom.flag': 'kept', 'jt808.status': 0 },
    sensors: { 'fuel-1': 41.9, ignition: 1 },
  },
  {
    timestamp: '2026-12-24T08:00:00.000Z',
    receivedAt: null,
    kind: 'batch',
    position: null,
    alarms: [],
    params: { 'jt808.event': 'captured' },
    sensors: { ignition: 0 },
  },
  {
    timestamp: '2026-12-24T07:15:00.000Z',
    receivedAt: '2026-12-24T07:15:02.000Z',
    kind: 'live',
    position: { ...POSITION, latitude: 36.705, longitude: -4.405, speed: 18, satellites: 8 },
    alarms: [],
    params: { 'position.valid': true, 'position.fix': true, source: 'live' },
    sensors: { 'fuel-1': 41.5, ignition: 1 },
  },
];

const DAY_SPECS: readonly (readonly [string, number, number, number, number])[] = [
  [DAY, MESSAGES.length, 2, 1, 3],
  ['2026-12-25', 0, 0, 0, 0],
  ['2026-12-26', 2, 1, 1, 1],
  ['2026-12-27', 1, 1, 0, 0],
  ['2026-12-28', 3, 2, 0, 2],
  ['2026-12-29', 0, 0, 0, 0],
];

const DAYS: DayCounts = {
  days: DAY_SPECS.map(([day, messages, trips, events, media]) => ({
    day,
    messages,
    trips,
    events,
    media,
  })),
};

const SENSORS: readonly SeriesSensor[] = [
  { key: 'fuel-1', label: 'Fuel', unit: 'L', type: 'fuelLevel', icon: 'fuel', digital: false },
  { key: 'ignition', label: 'Ignition', unit: '', type: 'ignition', icon: 'key', digital: true },
];

const valuesOf = (message: Message): Record<string, number> => {
  const values: Record<string, number> = {};
  for (const [key, value] of Object.entries(message.sensors)) values[key] = Number(value);
  return values;
};

const placeable = (message: Message): boolean =>
  message.position !== null &&
  message.params['position.valid'] !== false &&
  message.params['position.fix'] !== false;

const SERIES_POINTS: readonly SeriesPoint[] = MESSAGES.map((message) => {
  const position = message.position;
  return {
    at: message.timestamp,
    position:
      position && placeable(message)
        ? { latitude: position.latitude, longitude: position.longitude }
        : null,
    values: valuesOf(message),
    params: { ...message.params },
    alarms: [...message.alarms],
  };
});

const TRACK_POINTS: readonly TrackPoint[] = MESSAGES.flatMap((message) => {
  const position = message.position;
  return position && placeable(message)
    ? [
        {
          at: message.timestamp,
          position: {
            latitude: position.latitude,
            longitude: position.longitude,
            speed: position.speed,
          },
        },
      ]
    : [];
}).sort((one, other) => Date.parse(one.at) - Date.parse(other.at));

const bounds = (url: URL): { from: number; to: number; fullDay: boolean } | null => {
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (from === null || to === null) return null;
  const fromAt = Date.parse(from);
  const toAt = Date.parse(to);
  if (!Number.isFinite(fromAt) || !Number.isFinite(toAt)) return null;
  return {
    from: fromAt,
    to: toAt,
    fullDay: fromAt <= Date.parse(FULL_FROM) && toAt >= Date.parse(FULL_TO),
  };
};

export const rawTelemetryReply: FixtureReply = (url, init) => {
  const method = init?.method?.toUpperCase() ?? 'GET';
  if (method !== 'GET') return null;
  const prefix = '/v1/vehicles/';
  if (!url.pathname.startsWith(prefix)) return null;
  const rest = url.pathname.slice(prefix.length);
  const slash = rest.indexOf('/');
  if (slash < 0 || rest.slice(0, slash) !== UNIT) return null;
  const read = rest.slice(slash + 1);
  if (read === 'days') return { status: 200, answer: DAYS satisfies DayCounts };
  const span = bounds(url);
  if (read === 'messages') {
    const messages = span
      ? MESSAGES.filter((message) => {
          const moment = Date.parse(message.timestamp);
          return moment >= span.from && moment <= span.to;
        })
      : [...MESSAGES];
    const more = Boolean(span?.fullDay) && messages.length > 0;
    return { status: 200, answer: { messages, more } satisfies Messages };
  }
  if (read === 'sensors/series') {
    if (url.searchParams.get('every') !== '1' || !span) return null;
    const points = SERIES_POINTS.filter((point) => {
      const moment = Date.parse(point.at);
      return moment >= span.from && moment <= span.to;
    });
    return {
      status: 200,
      answer: { sensors: [...SENSORS], points, truncated: span.fullDay } satisfies SensorSeries,
    };
  }
  if (read === 'track') {
    if (url.searchParams.get('from') !== FULL_FROM || url.searchParams.get('to') !== FULL_TO) {
      return null;
    }
    return { status: 200, answer: { points: [...TRACK_POINTS] } satisfies Track };
  }
  return null;
};
