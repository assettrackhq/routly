// Geometry for the chart only: the table always retains every returned value. Midpoint boundaries
// place time and irregular gaps truthfully; a finite value scale avoids overflowing bar heights.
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
  const fraction =
    lowest < 0 && highest > 0
      ? lowest >= -Number.MIN_VALUE && highest <= Number.MIN_VALUE
        ? (value - lowest) / (highest - lowest) || 0
        : (value / 2 - lowest / 2) / (highest / 2 - lowest / 2)
      : (value - lowest) / (highest - lowest);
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
  const positions = samples.map((sample, at) => {
    const timestamp = Date.parse(sample.at);
    return duration !== null && Number.isFinite(timestamp)
      ? Math.min(1, Math.max(0, (timestamp - from) / duration))
      : samples.length === 1
        ? 0.5
        : at / (samples.length - 1);
  });
  return samples.map((sample, at) => {
    const position = positions[at] as number;
    const previous = positions[at - 1];
    const next = positions[at + 1];
    const left = previous === undefined ? 0 : previous / 2 + position / 2;
    const right = next === undefined ? 1 : position / 2 + next / 2;
    // Coincident timestamps share a one-ULP column inside their midpoint boundaries.
    const width = right - left || Number.EPSILON;
    return {
      id: at,
      sample,
      left: Math.min(1 - width, left),
      width,
      height:
        typeof sample.value === 'number' && Number.isFinite(sample.value)
          ? boundedHeight(sample.value, lowest, highest, height)
          : null,
    };
  });
}
