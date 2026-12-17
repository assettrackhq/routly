import { fuelBucketKey as bucketOf, DEFAULT_FUEL_PROFILE } from 'fleet-telematics-engine';
import { describe, expect, it } from 'vitest';
import { buildFuelRow } from '../aggregation.js';
import { fleetNormDays, withRateNorm } from '../normRows.js';
import { mergeNormBuckets, normByDay, normLiters } from '../rateNorm.js';

const norm = {
  ...DEFAULT_FUEL_PROFILE,
  consumptionMethod: 'rate' as const,
  normLPer100Km: 30,
  normIdleLPerHour: 2,
  seasonalMultiplier: 1.1,
  seasonalMonths: [12, 1, 2],
};

describe('rate norm consumption', () => {
  it('charges distance at the moving norm and idling at the hourly one', () => {
    // 200 km at 30 L/100 km plus 90 min idling at 2 L/h.
    expect(normLiters(norm, '2026-10-01', { distanceKm: 200, idleSeconds: 5400 })).toBeCloseTo(63);
  });

  it('applies the seasonal multiplier only in its months', () => {
    const day = { distanceKm: 100, idleSeconds: 0 };
    expect(normLiters(norm, '2026-01-15', day)).toBeCloseTo(33);
    expect(normLiters(norm, '2026-07-15', day)).toBeCloseTo(30);
  });

  it('puts a day in its week the way the level store does', () => {
    // 2026-10-15 is a Thursday.
    expect(bucketOf('2026-10-15', 'day', true)).toBe('2026-10-15');
    expect(bucketOf('2026-10-15', 'week', true)).toBe('2026-10-11');
    expect(bucketOf('2026-10-15', 'week', false)).toBe('2026-10-12');
    expect(bucketOf('2026-10-11', 'week', false)).toBe('2026-10-05');
  });

  it('adds norm days beside measured buckets, or replaces one unit’s measured figure', () => {
    const measured = [
      { bucket: '2026-10-01', fuel_consumed: 10, distance: 50, avg_fuel: 120, fuel_points: 40 },
    ];
    const days = normByDay(
      norm,
      new Map([
        ['2026-10-01', { distanceKm: 100, idleSeconds: 0 }],
        ['2026-10-02', { distanceKm: 10, idleSeconds: 0 }],
      ])
    );

    const added = mergeNormBuckets(measured, days, 'add');
    expect(added.map((r) => [r.bucket, r.fuel_consumed, r.distance])).toEqual([
      ['2026-10-01', 40, 150],
      ['2026-10-02', 3, 10],
    ]);

    const replaced = mergeNormBuckets(measured, days, 'replace');
    expect(replaced[0]).toMatchObject({ fuel_consumed: 30, distance: 100, avg_fuel: 120 });
  });

  it('recomputes only the norm units in the vehicle rows', () => {
    const row = (vehicleId: string) =>
      buildFuelRow({
        groupKey: vehicleId,
        groupLabel: vehicleId,
        vehicleId,
        fuelConsumed: 99,
        distance: 7,
        avgFuelLevel: null,
        pricePerLiter: 2,
        fillCount: 0,
        drainCount: 0,
        suddenDrainCount: 0,
        quality: 'LIMITED',
      });
    const usage = new Map([
      ['norm', new Map([['2026-10-01', { distanceKm: 100, idleSeconds: 0 }]])],
    ]);
    const [measured, onNorm] = withRateNorm(
      [row('sensor'), row('norm')],
      new Map([['norm', norm]]),
      usage,
      2
    );

    expect(measured).toMatchObject({ fuelConsumed: 99, consumptionMethod: 'sensor' });
    expect(onNorm).toMatchObject({
      fuelConsumed: 30,
      distance: 100,
      lPer100Km: 30,
      fuelCost: 60,
      quality: 'GOOD',
      consumptionMethod: 'rate',
    });
    expect(fleetNormDays(new Map([['norm', norm]]), usage).get('2026-10-01')?.liters).toBe(30);
  });
});
