// Geometry for the chart only: the table always retains every returned value. Time positions,
// clamped equal-width columns and a two-segment value scale avoid gaps that overflow mobile layouts
// and NaN heights from opposite extreme finite values.
import type { SeriesSample } from './model';

export interface ChartColumn {
  id: number;
  sample: SeriesSample;
  left: number;
  width: number;
  height: number | null;
}

const boundedHeight = (value: number, lowest: number, highest: number, height: number): number => {
  if (value === lowest && value === highest) return height / 2;
  const middle = lowest / 2 + highest / 2;
  const fraction =
    value <= middle
      ? ((value - lowest) / (middle - lowest)) * 0.5
      : 0.5 + ((value - middle) / (highest - middle)) * 0.5;
  return Math.min(height, Math.max(Math.min(2, height), fraction * height));
};

export function chartColumns(
  samples: readonly SeriesSample[],
  height: number,
  window?: { from: string; to: string },
): ChartColumn[] {
  const values = samples
    .map((sample) => sample.value)
    .filter((value): value is number => value !== null && Number.isFinite(value));
  let lowest = values[0] ?? 0;
  let highest = lowest;
  for (const value of values) {
    lowest = Math.min(lowest, value);
    highest = Math.max(highest, value);
  }
  const from = Date.parse(window?.from ?? samples[0]?.at ?? '');
  const to = Date.parse(window?.to ?? samples.at(-1)?.at ?? '');
  const duration = Number.isFinite(from) && Number.isFinite(to) && to > from ? to - from : null;
  const width = samples.length > 0 ? 1 / samples.length : 1;
  return samples.map((sample, at) => {
    const timestamp = Date.parse(sample.at);
    const position =
      duration !== null && Number.isFinite(timestamp)
        ? (timestamp - from) / duration
        : samples.length === 1
          ? 0.5
          : at / (samples.length - 1);
    return {
      id: at,
      sample,
      left: Math.min(1 - width, Math.max(0, position)),
      width,
      height:
        typeof sample.value === 'number' && Number.isFinite(sample.value)
          ? boundedHeight(sample.value, lowest, highest, height)
          : null,
    };
  });
}
