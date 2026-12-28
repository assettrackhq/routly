// Exact raw-telemetry reads for the evidence fixture and focused tests: a day strip, a messages
// page with valid, invalid, no-fix, neither-parameter and positionless messages, and a truncated
// every-message series. The contract test validates every answer against the wire schemas.

import type { FixtureRead } from './fixtures';
import type { DayCounts, Messages, SensorSeries } from './schema';

export const TELEMETRY_UNIT = 'fixture-1';
export const TELEMETRY_DAY = '2026-01-07';
// The strip fixture's clock and window: tests pin the clock to this day, and model.test.ts keeps
// this literal equal to the screen's fourteen-local-day stripQuery call. Kept free of that call at
// module load so a test that partially mocks @/lib/format can still import the shared fixtures.
export const TELEMETRY_TODAY = '2026-01-11';
export const TELEMETRY_STRIP = { from: '2025-12-29', to: TELEMETRY_TODAY } as const;
export const TELEMETRY_WINDOW = {
  from: '2026-01-07T00:00:00.000Z',
  to: '2026-01-07T23:59:59.999Z',
} as const;

const POSITION = {
  latitude: 36.721,
  longitude: -4.421,
  altitude: 32,
  speed: 48.5,
  direction: 120,
  satellites: 9,
};

export const TELEMETRY_DAYS: DayCounts = {
  days: [
    { day: '2026-01-05', messages: 2, trips: 1, events: 0, media: 0 },
    { day: '2026-01-06', messages: 3, trips: 2, events: 1, media: 1 },
    { day: TELEMETRY_DAY, messages: 6, trips: 2, events: 1, media: 3 },
    { day: '2026-01-08', messages: 0, trips: 0, events: 0, media: 0 },
    { day: '2026-01-09', messages: 1, trips: 1, events: 0, media: 2 },
    { day: '2026-01-10', messages: 0, trips: 0, events: 0, media: 0 },
    { day: '2026-01-11', messages: 4, trips: 1, events: 2, media: 1 },
  ],
};

export const TELEMETRY_MESSAGES: Messages = {
  messages: [
    {
      timestamp: '2026-01-07T10:00:05.900Z',
      receivedAt: '2026-01-07T10:00:06.000Z',
      kind: 'live',
      position: { ...POSITION },
      alarms: ['overspeed', 'harshBrake'],
      params: {
        'position.valid': true,
        'position.fix': true,
        'jt808.alarm': 1024,
        source: 'live',
      },
      sensors: { 'fuel-1': 42.5, ignition: 1 },
    },
    {
      timestamp: '2026-01-07T10:00:05.100Z',
      receivedAt: '2026-01-07T10:00:05.500Z',
      kind: 'stored',
      position: { ...POSITION, latitude: 36.7205, speed: 46.2 },
      alarms: [],
      params: {
        'position.valid': true,
        'position.fix': true,
        'jt808.alarm': 0,
      },
      sensors: { 'fuel-1': 42.4, ignition: 1 },
    },
    {
      timestamp: '2026-01-07T09:30:00.000Z',
      receivedAt: '2026-01-07T09:30:01.000Z',
      kind: 'stored',
      position: { ...POSITION, latitude: 36.719, longitude: -4.419 },
      alarms: ['powerCut'],
      params: {
        'position.valid': false,
        'position.fix': true,
        'jt808.alarm': 8,
      },
      sensors: { 'fuel-1': 42.1, ignition: 1 },
    },
    {
      timestamp: '2026-01-07T09:15:00.000Z',
      receivedAt: '2026-01-07T09:15:01.000Z',
      kind: 'stored',
      position: { ...POSITION, latitude: 0, longitude: 0, satellites: null },
      alarms: [],
      params: {
        'position.valid': true,
        'position.fix': false,
      },
      sensors: { 'fuel-1': 42, ignition: 1 },
    },
    {
      timestamp: '2026-01-07T08:45:00.000Z',
      receivedAt: '2026-01-07T11:00:00.000Z',
      kind: 'batch',
      position: { ...POSITION, latitude: 36.715, longitude: -4.415 },
      alarms: ['lateArrival'],
      params: {
        'custom.flag': 'kept',
        'jt808.status': 0,
      },
      sensors: { 'fuel-1': 41.9, ignition: 1 },
    },
    {
      timestamp: '2026-01-07T08:00:00.000Z',
      receivedAt: null,
      kind: 'batch',
      position: null,
      alarms: [],
      params: { 'jt808.event': 'captured' },
      sensors: { ignition: 0 },
    },
  ],
  more: true,
};

export const TELEMETRY_SERIES: SensorSeries = {
  sensors: [
    {
      key: 'fuel-1',
      label: 'Fuel',
      unit: 'L',
      type: 'fuelLevel',
      icon: 'fuel',
      digital: false,
    },
    {
      key: 'ignition',
      label: 'Ignition',
      unit: '',
      type: 'ignition',
      icon: 'key',
      digital: true,
    },
  ],
  points: [
    {
      at: '2026-01-07T08:45:00.000Z',
      position: { latitude: 36.715, longitude: -4.415 },
      values: { 'fuel-1': 41.9, ignition: 1 },
      params: { 'custom.flag': 'a,b"c', 'jt808.status': 0 },
      alarms: ['lateArrival'],
    },
    {
      at: '2026-01-07T09:30:00.000Z',
      position: null,
      values: { 'fuel-1': 42.1, ignition: 1 },
      params: { 'position.valid': false, 'jt808.alarm': 8 },
      alarms: ['powerCut'],
    },
    {
      at: '2026-01-07T10:00:05.900Z',
      position: { latitude: 36.721, longitude: -4.421 },
      values: { 'fuel-1': 42.5, ignition: 1 },
      params: { 'position.valid': true, 'position.fix': true, 'jt808.alarm': 1024 },
      alarms: ['overspeed', 'harshBrake'],
    },
  ],
  truncated: true,
};

export const TELEMETRY_SERIES_COMPLETE: SensorSeries = {
  ...TELEMETRY_SERIES,
  truncated: false,
};

export const telemetryReads: readonly FixtureRead[] = [
  {
    path: '/v1/vehicles/{id}/days',
    params: { id: TELEMETRY_UNIT },
    query: [
      ['from', TELEMETRY_STRIP.from],
      ['to', TELEMETRY_STRIP.to],
    ],
    answer: TELEMETRY_DAYS,
  },
  {
    path: '/v1/vehicles/{id}/messages',
    params: { id: TELEMETRY_UNIT },
    query: [
      ['from', TELEMETRY_WINDOW.from],
      ['to', TELEMETRY_WINDOW.to],
    ],
    answer: TELEMETRY_MESSAGES,
  },
  {
    path: '/v1/vehicles/{id}/sensors/series',
    params: { id: TELEMETRY_UNIT },
    query: [
      ['from', TELEMETRY_WINDOW.from],
      ['to', TELEMETRY_WINDOW.to],
      ['every', '1'],
    ],
    answer: TELEMETRY_SERIES,
  },
];
