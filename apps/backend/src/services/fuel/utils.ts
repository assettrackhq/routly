import { isUsableCalibration } from 'fleet-telematics-engine';
import type { SensorConfig } from '../../types/index.js';
import { resolveUnitSensors, type SensorRow } from '../sensors/unit/index.js';
import { FUEL_CACHE_BUCKET_SECONDS, MIN_FUEL_POINTS, QUALITY_RANK } from './constants.js';
import type { FuelQualityLabel } from './types.js';

export function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function computeFuelConsumed(stats?: {
  fuel_consumed?: number;
  first_fuel?: number;
  last_fuel?: number;
}): number {
  if (!stats) return 0;
  if (stats.fuel_consumed && stats.fuel_consumed > 0) {
    return stats.fuel_consumed;
  }
  if (stats.first_fuel && stats.last_fuel && stats.first_fuel > 0 && stats.last_fuel > 0) {
    return Math.max(0, stats.first_fuel - stats.last_fuel);
  }
  return 0;
}

/**
 * Kilometres for the window: the tracker's odometer where it reports one, the
 * trip log otherwise.
 *
 * A device that never sends `mileage` made `max(mileage) - min(mileage)` zero
 * for every vehicle, and a zero distance is indistinguishable from "did not
 * move" — so litres were shown while L/100 km and cost per kilometre stayed
 * blank. A negative delta means the odometer was reset or rolled over mid
 * window; the trip log is the more trustworthy number there too.
 */
export function resolveDistanceKm(odometerKm: number | undefined, tripKm: number | undefined) {
  if (typeof odometerKm === 'number' && odometerKm > 0) return odometerKm;
  return typeof tripKm === 'number' && tripKm > 0 ? tripKm : 0;
}

export function computeLPer100Km(fuelConsumed: number, distance: number): number | null {
  // No litres is no reading, not an efficiency of zero: on a fleet without
  // fuel probes every vehicle read "0 L/100km", as if it ran on air.
  if (!distance || distance <= 0 || fuelConsumed <= 0) {
    return null;
  }
  return round((fuelConsumed / distance) * 100, 2);
}

/** A vehicle as the fuel quality checks read it; `sensors` when its sensor rows were loaded. */
interface FuelVehicle {
  device?: { deviceType?: { protocol: string | null } | null } | null;
  ownSensors?: boolean;
  sensors?: SensorRow[];
  fuelTankVolume?: number | null;
}

function normalizeFuelConfig(vehicle: FuelVehicle): SensorConfig {
  // The fuel channel by type, from the unit's sensors when it has them (#110).
  const rawConfig = resolveUnitSensors({
    device: vehicle.device,
    ownSensors: vehicle.ownSensors,
    sensors: vehicle.sensors,
  }).config;
  const fuelConfig = rawConfig.fuel ? { ...rawConfig.fuel } : undefined;
  if (fuelConfig?.type === 'percent' && (!fuelConfig.tankVolume || fuelConfig.tankVolume <= 0)) {
    if (vehicle.fuelTankVolume && vehicle.fuelTankVolume > 0) {
      fuelConfig.tankVolume = vehicle.fuelTankVolume;
    }
  }
  return { ...rawConfig, fuel: fuelConfig };
}

export function hasFuelCalibration(vehicle: FuelVehicle): boolean {
  const config = normalizeFuelConfig(vehicle);
  const fuelConfig = config.fuel;
  if (!fuelConfig) {
    return false;
  }
  if (fuelConfig.type === 'liters') {
    return true;
  }
  if (fuelConfig.type === 'percent') {
    return !!fuelConfig.tankVolume && fuelConfig.tankVolume > 0;
  }
  // Same check the normalizer makes. Counting the points was enough to label a
  // vehicle GOOD while the table it counted produced no reading at all.
  return fuelConfig.type === 'raw' && isUsableCalibration(fuelConfig.calibration);
}

export function resolveFuelQuality(
  vehicle: FuelVehicle,
  stats?: { fuel_points?: number }
): FuelQualityLabel {
  const fuelPoints = stats?.fuel_points ?? 0;
  if (!fuelPoints || fuelPoints <= 0) {
    return 'NO_DATA';
  }

  if (!hasFuelCalibration(vehicle) || fuelPoints < MIN_FUEL_POINTS) {
    return 'LIMITED';
  }

  return 'GOOD';
}

export function mergeQuality(
  current: FuelQualityLabel,
  incoming: FuelQualityLabel
): FuelQualityLabel {
  return QUALITY_RANK[incoming] < QUALITY_RANK[current] ? incoming : current;
}

/**
 * A window, coarse enough to be asked for twice.
 *
 * Only the cache key is bucketed — the aggregation still runs over the exact
 * window the caller asked about. Two callers a few seconds apart therefore
 * share an answer computed for whichever of them arrived first, which is what
 * the bucket length bounds: see `FUEL_CACHE_BUCKET_SECONDS`.
 *
 * An unparseable value is passed through rather than collapsed to a constant:
 * a key that cannot be distinguished is worse than one that never matches.
 */
export function cacheWindow(value: string): string {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  const bucket = FUEL_CACHE_BUCKET_SECONDS * 1000;
  return new Date(Math.floor(parsed / bucket) * bucket).toISOString();
}
