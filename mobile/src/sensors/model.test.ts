import { describe, expect, it } from 'vitest';
import type { SensorSeries } from '@/api/schema';
import {
  calibrationDraft,
  calibrationEffectText,
  calibrationPointsText,
  formatNumber,
  formatValue,
  limitsText,
  pageOf,
  parseCalibration,
  periodWindow,
  sameCalibration,
  seriesSamples,
  seriesSummary,
  thinningNotice,
} from './model';

const series: SensorSeries = {
  sensors: [
    {
      key: 'fuel',
      label: 'Fuel',
      unit: 'L',
      type: 'fuelLevel',
      icon: 'fuel',
      digital: false,
    },
  ],
  points: [
    {
      at: '2026-01-01T00:00:00.000Z',
      position: null,
      values: { fuel: 20 },
      params: {},
      alarms: [],
    },
    { at: '2026-01-01T00:01:00.000Z', position: null, values: {}, params: {}, alarms: [] },
    {
      at: '2026-01-01T00:02:00.000Z',
      position: null,
      values: { fuel: 10 },
      params: {},
      alarms: [],
    },
  ],
};

describe('sensor history calculations', () => {
  it('makes the exact inclusive history window and reader-units samples with real gaps', () => {
    const now = Date.parse('2026-01-08T00:00:00.000Z');
    expect(periodWindow(7, now)).toEqual({
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-08T00:00:00.000Z',
    });
    const chart = seriesSamples(series, 'fuel', {
      speed: 'kmh',
      distance: 'km',
      volume: 'gal',
      temperature: 'c',
    });
    expect(chart.unit).toBe('gal');
    expect(chart.samples[0]?.value).toBeCloseTo(5.283441047, 9);
    expect(chart.samples[1]?.value).toBeNull();
    expect(chart.samples[2]?.value).toBeCloseTo(2.641720524, 9);
  });

  it('calculates finite extrema and averages without turning missing values into zero', () => {
    const chart = seriesSamples(series, 'fuel');
    expect(seriesSummary(chart.samples)).toEqual({
      count: 2,
      missing: 1,
      lowest: 10,
      highest: 20,
      average: 15,
    });
    const extreme = seriesSummary(
      Array.from({ length: 3 }, (_, at) => ({
        at: String(at),
        value: Number.MAX_VALUE,
      })),
    );
    expect(Number.isFinite(extreme.average)).toBe(true);
    expect(extreme.average).toBe(Number.MAX_VALUE);
    const negativeExtreme = seriesSummary(
      Array.from({ length: 3 }, (_, at) => ({
        at: String(at),
        value: -Number.MAX_VALUE,
      })),
    );
    expect(Number.isFinite(negativeExtreme.average)).toBe(true);
    expect(negativeExtreme.average).toBe(-Number.MAX_VALUE);
    const mixed = seriesSummary(
      [Number.MAX_VALUE, -Number.MAX_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE].map(
        (value, at) => ({ at: String(at), value }),
      ),
    );
    expect(mixed.average).toBe(0);
    const uneven = seriesSummary(
      [Number.MAX_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE].map((value, at) => ({
        at: String(at),
        value,
      })),
    );
    expect(Number.isFinite(uneven.average)).toBe(true);
    const expected = Number.MAX_VALUE / 3;
    expect(Math.abs((uneven.average as number) - expected)).toBeLessThanOrEqual(
      expected * Number.EPSILON,
    );
    expect(formatNumber(extreme.average as number)).not.toContain('Infinity');
    expect(seriesSummary([{ at: 'a', value: null }])).toEqual({
      count: 0,
      missing: 1,
      lowest: null,
      highest: null,
      average: null,
    });
  });

  it('describes thinning honestly and pages every returned row', () => {
    expect(thinningNotice()).toContain("install's chart series");
    expect(thinningNotice()).toContain('table lists every returned point');
    expect(pageOf([1, 2, 3, 4, 5], 9, 2)).toEqual({
      rows: [5],
      page: 3,
      pages: 3,
      start: 5,
      end: 5,
      total: 5,
    });
    expect(pageOf([], 1, 2)).toEqual({
      rows: [],
      page: 1,
      pages: 1,
      start: 0,
      end: 0,
      total: 0,
    });
  });

  it('formats values and limits without inventing absent bounds', () => {
    expect(formatValue(null, 'L')).toBe('Missing');
    expect(formatValue(12.345, 'L')).toBe('12.35 L');
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe('—');
    expect(limitsText({ min: null, max: null })).toBe('None');
    expect(limitsText({ min: 1, max: null })).toBe('At least 1');
    expect(limitsText({ min: null, max: 9 })).toBe('At most 9');
    expect(limitsText({ min: 12.345, max: 1e-7 })).toBe('12.345 to 1e-7');
    expect(calibrationPointsText([{ x: 12.345, y: -0.0000001 }])).toBe('(12.345, -1e-7)');
  });
});

describe('calibration drafts', () => {
  it.each(['', ' ', 'NaN', 'Infinity', '-Infinity', '1e999'])(
    'refuses a non-finite coordinate %j without dropping the draft',
    (value) => {
      const rows = [
        { x: value, y: '2' },
        { x: '3', y: '4' },
      ];
      expect(parseCalibration(rows).error).toContain('finite number');
      expect(rows).toEqual([
        { x: value, y: '2' },
        { x: '3', y: '4' },
      ]);
    },
  );

  it('accepts signed finite decimals and explains the fewer-than-two-points behavior', () => {
    expect(
      parseCalibration([
        { x: ' -1.5 ', y: '2.25' },
        { x: '0', y: '-0' },
      ]),
    ).toEqual({
      points: [
        { x: -1.5, y: 2.25 },
        { x: 0, y: -0 },
      ],
      error: null,
    });
    expect(calibrationEffectText(0)).toContain('fewer than two points apply no calibration');
    expect(calibrationEffectText(1)).toContain('fewer than two points apply no calibration');
    expect(calibrationEffectText(2)).toBe('2 points applied.');
  });

  it('compares the ordered points and drafts their exact coordinates', () => {
    const points = [{ x: 1.25, y: -2.5 }];
    expect(calibrationDraft(points)).toEqual([{ x: '1.25', y: '-2.5' }]);
    expect(sameCalibration(points, [{ x: 1.25, y: -2.5 }])).toBe(true);
    expect(sameCalibration(points, [{ x: -2.5, y: 1.25 }])).toBe(false);
    expect(sameCalibration(points, [])).toBe(false);
  });
});
