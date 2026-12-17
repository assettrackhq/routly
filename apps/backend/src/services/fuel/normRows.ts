import type { FuelProfile } from 'fleet-telematics-engine';
import { buildFuelRow } from './aggregation.js';
import { type DailyUsage, type NormDay, normByDay, normTotal } from './rateNorm.js';
import type { FuelOverviewRow } from './types.js';

/**
 * Vehicle rows with the units on a rate norm recomputed from it: litres from
 * the norm, distance from the trip log the norm was applied to, so L/100 km
 * reads back the norm itself. Every other row says it was measured by sensor.
 */
export function withRateNorm(
  rows: FuelOverviewRow[],
  norms: Map<string, FuelProfile>,
  usage: Map<string, DailyUsage>,
  pricePerLiter: number
): FuelOverviewRow[] {
  return rows.map((row) => {
    const norm = row.vehicleId ? norms.get(row.vehicleId) : undefined;
    if (!norm || !row.vehicleId) return { ...row, consumptionMethod: 'sensor' as const };
    const total = normTotal(normByDay(norm, usage.get(row.vehicleId)));
    return {
      ...buildFuelRow({
        ...row,
        fuelConsumed: total.liters,
        distance: total.distanceKm,
        pricePerLiter,
        quality: total.distanceKm > 0 || total.liters > 0 ? 'GOOD' : 'NO_DATA',
      }),
      consumptionMethod: 'rate' as const,
    };
  });
}

/** Every norm unit's days, summed per day, for the fleet's date view. */
export function fleetNormDays(
  norms: Map<string, FuelProfile>,
  usage: Map<string, DailyUsage>
): Map<string, NormDay> {
  const days = new Map<string, NormDay>();
  for (const [vehicleId, norm] of norms) {
    for (const [day, value] of normByDay(norm, usage.get(vehicleId))) {
      const sum = days.get(day) ?? { liters: 0, distanceKm: 0 };
      sum.liters += value.liters;
      sum.distanceKm += value.distanceKm;
      days.set(day, sum);
    }
  }
  return days;
}
