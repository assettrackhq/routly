import type { FuelBucketRow, FuelProfile } from 'fleet-telematics-engine';

/**
 * Consumption by rate norm (#114): litres per 100 km while moving and litres
 * per hour while idling, times a seasonal multiplier in the months it names.
 * For a unit with no level sensor, or one whose sensor is not trusted, this is
 * the figure the fuel pages and their exports show instead of the level-based
 * one. Distance is the trip log's, idling the idle intervals', both by UTC day.
 */

export type RateNorm = Pick<
  FuelProfile,
  'normLPer100Km' | 'normIdleLPerHour' | 'seasonalMultiplier' | 'seasonalMonths'
>;

export interface DayUsage {
  distanceKm: number;
  idleSeconds: number;
}

/** Usage per UTC day, keyed `YYYY-MM-DD`. */
export type DailyUsage = Map<string, DayUsage>;

export interface NormDay {
  liters: number;
  distanceKm: number;
}

/** Litres one day's driving and idling cost on the norm. */
export function normLiters(norm: RateNorm, day: string, usage: DayUsage): number {
  const month = Number(day.slice(5, 7));
  const seasonal = norm.seasonalMonths.includes(month) ? norm.seasonalMultiplier : 1;
  const moving = (usage.distanceKm * norm.normLPer100Km) / 100;
  const idling = (usage.idleSeconds / 3600) * norm.normIdleLPerHour;
  return (moving + idling) * seasonal;
}

/** Each day's norm litres and distance. */
export function normByDay(norm: RateNorm, usage: DailyUsage | undefined): Map<string, NormDay> {
  const days = new Map<string, NormDay>();
  for (const [day, u] of usage ?? []) {
    days.set(day, { liters: normLiters(norm, day, u), distanceKm: u.distanceKm });
  }
  return days;
}

/** The whole window on the norm. */
export function normTotal(days: Map<string, NormDay>): NormDay {
  let liters = 0;
  let distanceKm = 0;
  for (const d of days.values()) {
    liters += d.liters;
    distanceKm += d.distanceKm;
  }
  return { liters, distanceKm };
}

/**
 * Norm days folded into level buckets. `add` puts units on the norm beside
 * the units measured by sensor (the fleet's date view, whose level query
 * leaves them out); `replace` swaps one unit's measured litres and odometer
 * distance for the norm's while keeping its level average for the chart.
 */
export function mergeNormBuckets(
  rows: FuelBucketRow[],
  days: Map<string, NormDay>,
  mode: 'add' | 'replace',
  bucketKey: (day: string) => string = (day) => day
): FuelBucketRow[] {
  const byKey = new Map<string, FuelBucketRow>();
  for (const row of rows) {
    const key = row.bucket.slice(0, 10);
    byKey.set(key, {
      ...row,
      bucket: key,
      ...(mode === 'replace' ? { fuel_consumed: 0, distance: 0 } : {}),
    });
  }
  for (const [day, norm] of days) {
    const key = bucketKey(day);
    const row = byKey.get(key) ?? {
      bucket: key,
      fuel_consumed: 0,
      distance: 0,
      avg_fuel: 0,
      fuel_points: 0,
    };
    row.fuel_consumed = Number(row.fuel_consumed ?? 0) + norm.liters;
    row.distance = Number(row.distance ?? 0) + norm.distanceKm;
    byKey.set(key, row);
  }
  return [...byKey.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
}
