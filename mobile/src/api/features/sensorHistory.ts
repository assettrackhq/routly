// Sensor history, definitions and calibration for one unit, for the features fixture. Only the
// exact paths the Sensors screen uses are answered; everything else falls through.
import { accessFixture } from '../access.fixtures';
import type { FixtureReply } from '../fixtures';
import type {
  Action,
  Allowed,
  CalibrationPoint,
  SensorDef,
  SensorDefs,
  SensorSeries,
  SensorTemplates,
  SeriesPoint,
  SeriesSensor,
} from '../schema';
import { isRecord, readBody } from './body';

// A refused calibration write withdraws the fixture session's sensors.write for later mounts.
let denied = false;
const calibrations: Record<string, CalibrationPoint[]> = {
  battery: [
    { x: 0, y: 12 },
    { x: 100, y: 14.5 },
  ],
  fuel: [
    { x: 0, y: 0 },
    { x: 4095, y: 200 },
  ],
};
const noCalibration: CalibrationPoint[] = [];
const noIntervals: SensorDef['intervals'] = [];
const base = {
  calibration: noCalibration,
  min: null,
  max: null,
  validator: null,
  digital: null,
  intervals: noIntervals,
  shown: true,
  unavailable: null,
  channel: null,
  template: null,
} satisfies Partial<SensorDef>;
const sensor = (
  value: Pick<SensorDef, 'id' | 'name' | 'type' | 'formula' | 'unit' | 'icon'> & Partial<SensorDef>,
): SensorDef => ({ ...base, ...value });
const sensorDefs = (): SensorDef[] => [
  sensor({
    id: 'fixture-sensor-battery',
    type: 'custom',
    name: 'Battery voltage',
    formula: 'battery',
    unit: 'V',
    icon: 'battery',
    calibration: calibrations.battery ?? [],
    min: 10,
    max: 15,
    channel: 1,
  }),
  sensor({
    id: 'fixture-sensor-fuel',
    type: 'fuelLevel',
    name: 'Fuel level',
    formula: 'fuel',
    unit: 'L',
    icon: 'fuel',
    calibration: calibrations.fuel ?? [],
    min: 0,
    max: 200,
    channel: 2,
  }),
  sensor({
    id: 'fixture-sensor-ignition',
    type: 'system',
    name: 'Ignition',
    formula: 'ignition',
    unit: '',
    icon: 'key',
    channel: 0,
    digital: { on: { word: 'On', tone: 'green' }, off: { word: 'Off', tone: 'neutral' } },
  }),
  sensor({
    id: 'fixture-sensor-cargo',
    type: 'custom',
    name: 'Cargo temperature',
    formula: 'temp1',
    unit: '°C',
    icon: 'thermometer',
    min: -30,
    max: 10,
    channel: 3,
    template: { id: 'fixture-template-cold', name: 'Cold chain' },
  }),
];
const TEMPLATES: SensorTemplates = {
  templates: [
    {
      id: 'fixture-template-cold',
      name: 'Cold chain',
      units: 1,
      entries: [
        {
          id: 'fixture-template-entry-temp',
          type: 'custom',
          name: 'Cargo temperature',
          unit: '°C',
          calibration: [],
          min: -30,
          max: 10,
          validator: null,
          icon: 'thermometer',
          digital: null,
          intervals: [],
          shown: true,
          unavailable: null,
          formulas: ['temp1'],
          channel: 3,
        },
      ],
    },
  ],
};
const SERIES_SENSORS: SeriesSensor[] = [
  {
    key: 'battery',
    label: 'Battery voltage',
    unit: 'V',
    type: 'custom',
    icon: 'battery',
    digital: false,
  },
  { key: 'fuel', label: 'Fuel level', unit: 'L', type: 'fuelLevel', icon: 'fuel', digital: false },
];
const TRIP_WINDOWS = new Set([
  '2026-12-24T08:00:00.000Z|2026-12-24T08:40:00.000Z',
  '2026-12-24T09:00:00.000Z|2026-12-24T09:30:00.000Z',
  '2026-12-24T10:00:00.000Z|2026-12-24T10:20:00.000Z',
  '2026-12-24T11:00:00.000Z|2026-12-24T11:20:00.000Z',
]);
const historyPoints = (from: string, to: string): SeriesPoint[] => {
  const start = Date.parse(from);
  const finish = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(finish) || finish <= start) return [];
  const points: SeriesPoint[] = [];
  const steps = 15;
  for (let at = 0; at < steps; at += 1) {
    const when = start + Math.round(((finish - start) * at) / (steps - 1));
    const values: Record<string, number> = { fuel: Math.round((150 - at * 3.2) * 10) / 10 };
    if (at < 4 || at > 6) values.battery = Math.round((12.5 + (at % 4) * 0.2) * 10) / 10;
    points.push({
      at: new Date(when).toISOString(),
      position: { latitude: 36.71 + at * 0.0004, longitude: -4.5 + at * 0.0006 },
      values,
      params: {},
      alarms: [],
    });
  }
  return points;
};
const parseCalibration = (init?: RequestInit): CalibrationPoint[] | null => {
  const body = readBody(init);
  if (!body || Object.keys(body).join() !== 'calibration') return null;
  const raw = body.calibration;
  if (!Array.isArray(raw)) return null;
  const points: CalibrationPoint[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) return null;
    const keys = Object.keys(entry).join();
    if (keys !== 'x,y' && keys !== 'y,x') return null;
    const { x, y } = entry;
    if (typeof x !== 'number' || !Number.isFinite(x)) return null;
    if (typeof y !== 'number' || !Number.isFinite(y)) return null;
    points.push({ x, y });
  }
  return points;
};

export const sensorAccess = (): Allowed => {
  const granted: Action[] = ['video.watch', 'report.run', 'alerts.read', 'tacho.read'];
  return accessFixture(
    denied ? 'viewer' : 'owner',
    denied ? granted : [...granted, 'sensors.write'],
  );
};

export const sensorHistoryReply: FixtureReply = (url, init) => {
  const method = init?.method?.toUpperCase() ?? 'GET';
  if (method === 'GET' && url.pathname === '/v1/users/allowed') {
    return { status: 200, answer: sensorAccess() };
  }
  if (method === 'GET' && url.pathname === '/v1/sensor-templates') {
    return { status: 200, answer: TEMPLATES };
  }
  const prefix = '/v1/vehicles/';
  if (!url.pathname.startsWith(prefix)) return null;
  const rest = url.pathname.slice(prefix.length);
  const slash = rest.indexOf('/');
  if (slash < 0) return null;
  const unit = rest.slice(0, slash);
  const read = rest.slice(slash + 1);
  if (!/^fixture-[123]$/.test(unit)) return null;
  if (method === 'GET' && read === 'sensors/config') {
    if (unit === 'fixture-1') {
      return {
        status: 200,
        answer: {
          sensors: sensorDefs(),
          template: null,
          parameters: ['battery', 'fuel', 'temp1'],
        } satisfies SensorDefs,
      };
    }
    if (unit === 'fixture-2') {
      return {
        status: 200,
        answer: { sensors: [], template: null, parameters: [] } satisfies SensorDefs,
      };
    }
    return { status: 500, answer: { error: 'fixture sensor definitions read failed' } };
  }
  if (method === 'GET' && read === 'sensors/series') {
    if (url.searchParams.get('every') === '1') return null;
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if (!from || !to || TRIP_WINDOWS.has(`${from}|${to}`)) return null;
    if (unit === 'fixture-1') {
      return {
        status: 200,
        answer: { sensors: SERIES_SENSORS, points: historyPoints(from, to) } satisfies SensorSeries,
      };
    }
    if (unit === 'fixture-2') {
      return { status: 200, answer: { sensors: [], points: [] } satisfies SensorSeries };
    }
    return { status: 500, answer: { error: 'fixture sensor history read failed' } };
  }
  if (method !== 'PATCH' || unit !== 'fixture-1') return null;
  const cut = read.lastIndexOf('/');
  if (cut < 0 || read.slice(0, cut) !== 'sensors/config') return null;
  const sensorId = read.slice(cut + 1);
  if (sensorId === 'fixture-sensor-battery') {
    const points = parseCalibration(init);
    if (!points) {
      return { status: 400, answer: { error: 'calibration needs finite x and y for every point' } };
    }
    calibrations.battery = points;
    return { status: 200, answer: sensorDefs()[0] };
  }
  if (sensorId === 'fixture-sensor-fuel') {
    denied = true;
    return { status: 403, answer: { error: 'calibration is refused by the install policy' } };
  }
  if (sensorId === 'fixture-sensor-ignition' || sensorId === 'fixture-sensor-cargo') {
    denied = true;
    return { status: 403, answer: { error: 'system and template sensors are read-only' } };
  }
  return null;
};
