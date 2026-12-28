// Sensor history, calibration drafts and definition wording for one unit. Pure calculations:
// screens and request tests share the same rules for gaps, statistics, paging and finite points.
import type { CalibrationPoint, Measurement, SensorDef, SensorSeries } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { convertReading } from '@/lib/format';

export interface PeriodChoice {
  value: string;
  label: string;
  days: number;
}

export const sensorPeriods = (): PeriodChoice[] => {
  const days = [LIMITS.sensorShortDays, LIMITS.sensorDays, LIMITS.sensorLongDays];
  return [...new Set(days)].map((count) => ({
    value: String(count),
    label: count === 1 ? '24 hours' : `${count} days`,
    days: count,
  }));
};

/** The inclusive-from, inclusive-to window ending now, as the series query expects. */
export const periodWindow = (days: number, now = Date.now()): { from: string; to: string } => ({
  from: new Date(now - days * 86_400_000).toISOString(),
  to: new Date(now).toISOString(),
});

export interface SeriesSample {
  at: string;
  /** Null is a missing value for this sensor at that returned point: a gap, never zero. */
  value: number | null;
}

/** One sensor's returned values in the reader's units; an unknown unit stays as the install sent it. */
export function seriesSamples(
  series: SensorSeries,
  key: string,
  measurement?: Measurement,
): { label: string; unit: string; samples: SeriesSample[]; digital: boolean } {
  const sensor = series.sensors.find((one) => one.key === key);
  if (!sensor) return { label: key, unit: '', samples: [], digital: false };
  let unit = sensor.unit;
  let convertedAny = false;
  const samples = series.points.map((point) => {
    const raw = point.values[key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return { at: point.at, value: null };
    if (measurement) {
      const converted = convertReading(raw, sensor.unit, measurement);
      if (converted) {
        unit = converted.unit;
        if (Number.isFinite(converted.value)) {
          convertedAny = true;
          return { at: point.at, value: converted.value };
        }
        return { at: point.at, value: null };
      }
    }
    return { at: point.at, value: raw };
  });
  return {
    label: sensor.label,
    unit: convertedAny || !measurement ? unit : sensor.unit,
    samples,
    digital: sensor.digital,
  };
}

export interface SeriesSummary {
  count: number;
  missing: number;
  lowest: number | null;
  highest: number | null;
  average: number | null;
}

export function seriesSummary(samples: readonly SeriesSample[]): SeriesSummary {
  const values = samples
    .map((sample) => sample.value)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (values.length === 0)
    return { count: 0, missing: samples.length, lowest: null, highest: null, average: null };
  let lowest = values[0] as number;
  let highest = lowest;
  for (const value of values) {
    if (value < lowest) lowest = value;
    if (value > highest) highest = value;
  }
  // Scaling each contribution before adding cannot overflow as it stays within one input's weight.
  let positive = 0;
  let positiveCount = 0;
  let negative = 0;
  let negativeCount = 0;
  for (const value of values) {
    if (value < 0) {
      negativeCount += 1;
      negative = negative * ((negativeCount - 1) / negativeCount) + value / negativeCount;
    } else {
      positiveCount += 1;
      positive = positive * ((positiveCount - 1) / positiveCount) + value / positiveCount;
    }
  }
  const average = values.every((value) => value === values[0])
    ? lowest
    : positive * (positiveCount / values.length) + negative * (negativeCount / values.length);
  return {
    count: values.length,
    missing: samples.length - values.length,
    lowest,
    highest,
    average,
  };
}

const TWO_DECIMALS = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
  useGrouping: false,
});

const exactNumber = (value: number): string => (Number.isFinite(value) ? String(value) : '—');

export const formatNumber = (value: number): string =>
  Number.isFinite(value) ? TWO_DECIMALS.format(value) : '—';

export const formatValue = (value: number | null, unit: string): string =>
  value === null || !Number.isFinite(value)
    ? 'Missing'
    : unit
      ? `${formatNumber(value)} ${unit}`
      : formatNumber(value);

/** A table value exactly as returned, without rounding; a missing value keeps its word. */
export const formatExactValue = (value: number | null, unit: string): string =>
  value === null || !Number.isFinite(value)
    ? 'Missing'
    : `${exactNumber(value)}${unit ? ` ${unit}` : ''}`;

/** The route thins its default chart projection but has no flag saying whether points were lost. */
export const thinningNotice = (): string =>
  `History uses the install's chart series, thinned to about ${LIMITS.sensorChartPoints} points when the window is larger. The table lists every returned point.`;

export interface Paged<T> {
  rows: T[];
  page: number;
  pages: number;
  start: number;
  end: number;
  total: number;
}

export function pageOf<T>(
  items: readonly T[],
  requested: number,
  size = LIMITS.sensorTableRows,
): Paged<T> {
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(1, Math.floor(requested) || 1), pages);
  const start = (page - 1) * size;
  const end = Math.min(total, start + size);
  return {
    rows: items.slice(start, end),
    page,
    pages,
    start: total === 0 ? 0 : start + 1,
    end,
    total,
  };
}

export const limitsText = (sensor: Pick<SensorDef, 'min' | 'max'>): string => {
  if (sensor.min === null && sensor.max === null) return 'None';
  if (sensor.min !== null && sensor.max !== null)
    return `${exactNumber(sensor.min)} to ${exactNumber(sensor.max)}`;
  if (sensor.min !== null) return `At least ${exactNumber(sensor.min)}`;
  return `At most ${exactNumber(sensor.max as number)}`;
};

export const calibrationPointsText = (points: readonly CalibrationPoint[]): string =>
  points.length === 0
    ? 'None'
    : points.map((point) => `(${exactNumber(point.x)}, ${exactNumber(point.y)})`).join(', ');

export const CALIBRATION_SHORT_NOTE =
  'Fewer than two calibration points apply no calibration; values pass through unchanged.';

export const calibrationEffectText = (count: number): string =>
  count >= 2
    ? `${count} points applied.`
    : count === 1
      ? '1 point: fewer than two points apply no calibration.'
      : 'No points: fewer than two points apply no calibration.';

export interface CalibrationRow {
  x: string;
  y: string;
}

export const calibrationDraft = (points: readonly CalibrationPoint[]): CalibrationRow[] =>
  points.map((point) => ({ x: String(point.x), y: String(point.y) }));

/** Every coordinate must be a finite number; an unparseable row refuses the whole table locally. */
export function parseCalibration(rows: readonly CalibrationRow[]): {
  points: CalibrationPoint[];
  error: string | null;
} {
  const points: CalibrationPoint[] = [];
  for (let at = 0; at < rows.length; at += 1) {
    const row = rows[at];
    if (!row) continue;
    const x = row.x.trim();
    const y = row.y.trim();
    if (x === '') return { points: [], error: `Point ${at + 1} needs a finite number for x.` };
    if (y === '') return { points: [], error: `Point ${at + 1} needs a finite number for y.` };
    const px = Number(x);
    const py = Number(y);
    if (!Number.isFinite(px))
      return { points: [], error: `Point ${at + 1} x must be a finite number.` };
    if (!Number.isFinite(py))
      return { points: [], error: `Point ${at + 1} y must be a finite number.` };
    points.push({ x: px, y: py });
  }
  return { points, error: null };
}

export const sameCalibration = (
  left: readonly CalibrationPoint[],
  right: readonly CalibrationPoint[],
): boolean =>
  left.length === right.length &&
  left.every((point, at) => point.x === right[at]?.x && point.y === right[at]?.y);
