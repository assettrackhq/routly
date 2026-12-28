// Trip sensor charts read only the returned points inside the trip's own window; the cursor marks
// a moment, and a moment without a returned value says so rather than estimating one.
import type { Measurement, SensorSeries } from '@/api/schema';
import {
  type SeriesSample,
  type SeriesSummary,
  seriesSamples,
  seriesSummary,
} from '@/sensors/model';
import { fractionAt, pointsIn, type ReplayWindow } from './replay';

export interface TripSensor {
  key: string;
  label: string;
  unit: string;
  digital: boolean;
}

export interface TripSensorSeries extends TripSensor {
  samples: SeriesSample[];
  summary: SeriesSummary;
}

const finiteValue = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export const tripSensors = (series: SensorSeries): TripSensor[] =>
  series.sensors.map((sensor) => ({
    key: sensor.key,
    label: sensor.label,
    unit: sensor.unit,
    digital: sensor.digital,
  }));

/** The returned points inside the trip window, oldest first; both ends included. */
export function pointsWithin(series: SensorSeries, window: ReplayWindow): SensorSeries {
  return { ...series, points: pointsIn(series.points, window) };
}

/** One chosen sensor over the trip: its converted samples and trip-only statistics. */
export function tripSensorSeries(
  series: SensorSeries,
  window: ReplayWindow,
  key: string,
  measurement?: Measurement,
): TripSensorSeries | null {
  const sensor = series.sensors.find((one) => one.key === key);
  if (!sensor) return null;
  const drawn = seriesSamples(pointsWithin(series, window), key, measurement);
  return {
    key: sensor.key,
    label: drawn.label,
    unit: drawn.unit,
    digital: sensor.digital,
    samples: drawn.samples,
    summary: seriesSummary(drawn.samples),
  };
}

export interface SensorCursor {
  /** The returned sample at the exact cursor instant; null when none was returned then. */
  sample: SeriesSample | null;
  /** The returned value at the cursor; null means no reading exists there. */
  value: number | null;
}

export function readingAtCursor(samples: readonly SeriesSample[], at: number): SensorCursor {
  let sample: SeriesSample | null = null;
  for (const candidate of samples) {
    if (Date.parse(candidate.at) === at) sample = candidate;
  }
  return { sample, value: sample === null ? null : finiteValue(sample.value) };
}

export interface PlotPoint {
  at: number;
  value: number | null;
  x: number;
  y: number | null;
}

export interface PlotSegment {
  kind: 'line' | 'flat' | 'step';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface SensorPlot {
  points: PlotPoint[];
  segments: PlotSegment[];
  lowest: number | null;
  highest: number | null;
}

const plotBounds = (samples: readonly SeriesSample[]) => {
  const values = samples
    .map((sample) => finiteValue(sample.value))
    .filter((value): value is number => value !== null);
  if (values.length === 0) return { lowest: null, highest: null };
  let lowest = values[0] as number;
  let highest = lowest;
  for (const value of values) {
    lowest = Math.min(lowest, value);
    highest = Math.max(highest, value);
  }
  return { lowest, highest };
};

/**
 * The drawn path in chart pixels: a line between consecutive returned values, or a flat-then-step
 * for an on/off sensor. A missing value breaks the path rather than drawing through zero.
 */
export function chartPlot(
  samples: readonly SeriesSample[],
  window: ReplayWindow,
  width: number,
  height: number,
  digital: boolean,
  padding = 6,
): SensorPlot {
  const { lowest, highest } = plotBounds(samples);
  const pad = Math.max(0, Math.min(padding, height / 4));
  const usable = Math.max(0, height - pad * 2);
  const span = lowest !== null && highest !== null ? highest - lowest : 0;
  const yOf = (value: number): number => {
    if (lowest === null || highest === null || span === 0) return height / 2;
    const fraction = (value - lowest) / span;
    return height - pad - fraction * usable;
  };
  const points: PlotPoint[] = samples.map((sample) => {
    const at = Date.parse(sample.at);
    const value = finiteValue(sample.value);
    return {
      at,
      value,
      x: Number.isFinite(at) ? fractionAt(window, at) * width : 0,
      y: value === null ? null : yOf(value),
    };
  });
  const segments: PlotSegment[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1] as PlotPoint;
    const current = points[index] as PlotPoint;
    if (previous.y === null || current.y === null) continue;
    if (digital) {
      segments.push({
        kind: 'flat',
        x1: previous.x,
        y1: previous.y,
        x2: current.x,
        y2: previous.y,
      });
      segments.push({
        kind: 'step',
        x1: current.x,
        y1: previous.y,
        x2: current.x,
        y2: current.y,
      });
    } else {
      segments.push({
        kind: 'line',
        x1: previous.x,
        y1: previous.y,
        x2: current.x,
        y2: current.y,
      });
    }
  }
  return { points, segments, lowest, highest };
}
