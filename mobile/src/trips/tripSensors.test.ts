// The trip sensor chart's arithmetic: only points inside the trip, only returned values at a
// cursor's exact moment, steps for on/off sensors and a gap wherever a value is missing.
import { describe, expect, it } from 'vitest';
import type { SensorSeries } from '@/api/schema';
import {
  chartPlot,
  pointsWithin,
  readingAtCursor,
  tripSensorSeries,
  tripSensors,
} from './tripSensors';

const WINDOW = {
  from: Date.parse('2026-03-28T22:45:00.000Z'),
  to: Date.parse('2026-03-29T01:15:00.000Z'),
};

const point = (at: string, values: Record<string, number>) => ({
  at,
  position: null,
  values,
  params: {},
  alarms: [],
});

const SERIES: SensorSeries = {
  sensors: [
    { key: 'fuel', label: 'Tank', unit: 'L', type: 'fuelLevel', icon: 'fuel', digital: false },
    { key: 'ignition', label: 'Ignition', unit: '', type: 'ignition', icon: 'key', digital: true },
  ],
  points: [
    point('2026-03-28T22:00:00.000Z', { fuel: 99, ignition: 1 }),
    point('2026-03-28T22:45:00.000Z', { fuel: 10, ignition: 0 }),
    point('2026-03-28T23:15:00.000Z', { fuel: 20, ignition: 1 }),
    point('2026-03-28T23:45:00.000Z', { ignition: 0 }),
    point('2026-03-29T01:15:00.000Z', { fuel: 30, ignition: 1 }),
    point('2026-03-29T02:00:00.000Z', { fuel: 50, ignition: 1 }),
  ],
};

describe('trip sensor helpers', () => {
  it('names the unit sensors and their kind', () => {
    expect(tripSensors(SERIES)).toEqual([
      { key: 'fuel', label: 'Tank', unit: 'L', digital: false },
      { key: 'ignition', label: 'Ignition', unit: '', digital: true },
    ]);
  });

  it('keeps only returned points inside the trip window, both ends included, oldest first', () => {
    const kept = pointsWithin(SERIES, WINDOW);
    expect(kept.points.map((entry) => entry.at)).toEqual([
      '2026-03-28T22:45:00.000Z',
      '2026-03-28T23:15:00.000Z',
      '2026-03-28T23:45:00.000Z',
      '2026-03-29T01:15:00.000Z',
    ]);
  });

  it('keeps the server order when two points share an instant', () => {
    const shared = pointsWithin(
      {
        ...SERIES,
        points: [
          point('2026-03-28T23:15:00.000Z', { fuel: 20 }),
          point('2026-03-28T22:45:00.000Z', { fuel: 10 }),
          point('2026-03-28T23:15:00.000Z', { fuel: 21 }),
        ],
      },
      WINDOW,
    );
    expect(shared.points.map((entry) => entry.values.fuel)).toEqual([10, 20, 21]);
  });

  it('summarises one sensor over the trip only, matching the fixture', () => {
    const fuel = tripSensorSeries(SERIES, WINDOW, 'fuel');
    expect(fuel?.samples.map((sample) => sample.value)).toEqual([10, 20, null, 30]);
    expect(fuel?.summary).toEqual({ count: 3, missing: 1, lowest: 10, highest: 30, average: 20 });
    expect(tripSensorSeries(SERIES, WINDOW, 'unknown')).toBeNull();
  });

  it('reads only the returned value at the cursor instant and never estimates between points', () => {
    const fuel = tripSensorSeries(SERIES, WINDOW, 'fuel');
    const samples = fuel?.samples ?? [];
    expect(readingAtCursor(samples, Date.parse('2026-03-28T23:15:00.000Z')).value).toBe(20);
    expect(readingAtCursor(samples, Date.parse('2026-03-28T23:00:00.000Z'))).toEqual({
      sample: null,
      value: null,
    });
    expect(readingAtCursor(samples, Date.parse('2026-03-28T23:45:00.000Z'))).toEqual({
      sample: { at: '2026-03-28T23:45:00.000Z', value: null },
      value: null,
    });
    expect(readingAtCursor(samples, Date.parse('2026-03-28T23:45:00.000Z')).sample).not.toBeNull();
  });

  it('draws a line between returned values and breaks it at a missing value', () => {
    const samples = tripSensorSeries(SERIES, WINDOW, 'fuel')?.samples ?? [];
    const plot = chartPlot(samples, WINDOW, 200, 100, false, 10);
    expect(plot.points.map((entry) => entry.value)).toEqual([10, 20, null, 30]);
    expect(plot.segments.every((segment) => segment.kind === 'line')).toBe(true);
    // The gap between 20 and 30 has no segment, so only 10→20 is drawn.
    expect(plot.segments).toHaveLength(1);
    expect(plot.segments[0]).toMatchObject({ x1: 0, x2: 40 });
    expect(plot.lowest).toBe(10);
    expect(plot.highest).toBe(30);
  });

  it('draws an on/off sensor as flat runs joined by steps', () => {
    const samples = tripSensorSeries(SERIES, WINDOW, 'ignition')?.samples ?? [];
    const plot = chartPlot(samples, WINDOW, 200, 100, true, 10);
    expect(samples.map((sample) => sample.value)).toEqual([0, 1, 0, 1]);
    expect(plot.segments.map((segment) => segment.kind)).toEqual([
      'flat',
      'step',
      'flat',
      'step',
      'flat',
      'step',
    ]);
    expect(plot.segments[0]?.y1).toBe(plot.points[0]?.y);
    expect(plot.segments[0]?.y2).toBe(plot.points[0]?.y);
    expect(plot.segments[1]?.x1).toBe(plot.points[1]?.x);
    expect(plot.segments[1]?.y2).toBe(plot.points[1]?.y);
    expect(plot.points[1]?.y).toBeLessThan(plot.points[0]?.y ?? 0);
  });

  it('breaks an on/off path at a missing value instead of holding the previous state', () => {
    const plot = chartPlot(
      [
        { at: '2026-03-28T22:45:00.000Z', value: 0 },
        { at: '2026-03-28T23:15:00.000Z', value: null },
        { at: '2026-03-28T23:45:00.000Z', value: 1 },
      ],
      WINDOW,
      200,
      100,
      true,
      10,
    );
    expect(plot.segments).toEqual([]);
  });

  it('centres a constant reading in the chart', () => {
    const plot = chartPlot([{ at: '2026-03-28T22:45:00.000Z', value: 7 }], WINDOW, 200, 100, false);
    expect(plot.segments).toEqual([]);
    expect(plot.points[0]?.y).toBe(50);
    expect(plot.points[0]?.x).toBe(0);
  });
});
