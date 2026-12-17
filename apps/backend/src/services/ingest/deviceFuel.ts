import { CHANNEL_NAMES, isFuelTankSensor } from '@routly/shared';
import type { FastifyInstance } from 'fastify';
import type { SensorDefinitions } from 'fleet-telematics-engine';
import {
  effectiveFuelProfile,
  type FuelProfile,
  planMappingSensors,
  sensorReader,
} from 'fleet-telematics-engine';
import type { NormalizedMessage } from '../../types/index.js';
import { loadMappingLadder, sharedDefinitionsFor } from '../sensors/mappings.js';
import {
  channelOf,
  findSensorRow,
  hasOwnSensors,
  mappingRow,
  resolveUnitSensors,
  type SensorRow,
} from '../sensors/unit/index.js';
import { configuredProfiles } from './deviceProfiles.js';

/**
 * The fuel module as ingest needs it (#114), resolved with the cached device
 * index rather than per batch or per message: one profile resolution for the
 * whole fleet a minute, and a fuel settings write clears the cache.
 */
export interface DeviceFuel {
  /** Absent: the shipped defaults, which is what every unit ran on before. */
  fuel?: FuelProfile;
  /** Sensor names whose readings sum into `fuelLevel`; absent leaves it as read. */
  fuelTanks?: string[];
  /** Definitions to read them with, for a unit still on the shared mapping. */
  fuelDefinitions?: SensorDefinitions;
}

interface FuelVehicle {
  device?: { deviceType?: { protocol: string | null } | null } | null;
  id: string;
  organizationId: string;
  assetClass: string;
  ownSensors?: boolean | null;
  sensors: SensorRow[];
}

/**
 * Each vehicle's fuel profile and tanks. A failure resolves to nothing — the
 * defaults — because a profile table that cannot be read must not cost the
 * fleet its telemetry; it gets what it had before the module existed.
 */
export async function resolveDeviceFuel(
  fastify: FastifyInstance,
  vehicles: FuelVehicle[]
): Promise<Map<string, DeviceFuel>> {
  const result = new Map<string, DeviceFuel>();
  const profiles = await configuredProfiles(
    fastify,
    'fuel',
    vehicles.map((v) => v.id)
  );

  let ladder: Awaited<ReturnType<typeof loadMappingLadder>> | undefined;

  for (const vehicle of vehicles) {
    const configured = profiles.get(vehicle.id);
    if (!configured && vehicle.assetClass !== 'UNPOWERED') continue;

    const fuel = effectiveFuelProfile(configured, vehicle.assetClass);
    if (fuel.levelSensors.length === 0 || hasOwnSensors(vehicle)) {
      const fuelTanks = tankReaders(vehicle.sensors, fuel.levelSensors);
      result.set(vehicle.id, { fuel, ...(fuelTanks ? { fuelTanks } : {}) });
      continue;
    }
    // On the shared mapping (#196): the tanks are the mapping's sensors, by
    // the `mapping:<name>` ids its list carries, read with its definitions.
    ladder ??= await loadMappingLadder(fastify);
    const definitions = sharedDefinitionsFor(ladder, vehicle);
    const rows = (planMappingSensors(resolveUnitSensors(vehicle).config, definitions) ?? []).map(
      mappingRow
    );
    const fuelTanks = tankReaders(rows, fuel.levelSensors);
    result.set(vehicle.id, {
      fuel,
      ...(fuelTanks ? { fuelTanks, fuelDefinitions: definitions } : {}),
    });
  }
  return result;
}

/**
 * The names the chosen level sensors are read by: the channel sensor as
 * `fuelLevel`, any other tank by its own name. A `mapping:<name>` choice made
 * while the unit was on the shared mapping finds its sensor by name after the
 * unit gets its own list. Nothing when the choice is empty or is the channel
 * alone — that is how the level has always been read, and the message is
 * left untouched.
 */
export function tankReaders(sensors: SensorRow[], chosen: string[]): string[] | undefined {
  if (chosen.length === 0) return undefined;
  const names = chosen
    .map((id) => findSensorRow(sensors, id))
    .filter((s): s is SensorRow => s !== undefined && isFuelTankSensor(s))
    .map((s) => (channelOf(s) === 'fuel' ? CHANNEL_NAMES.fuel : s.name));
  if (names.length === 0) return undefined;
  if (names.length === 1 && names[0] === CHANNEL_NAMES.fuel) return undefined;
  return names;
}

/**
 * Several tanks are one level: the sum of every chosen sensor. A tank that
 * did not report leaves the level unknown for this message rather than
 * reading as a tank suddenly emptied, which would be a drain nobody made.
 */
export function sumFuelTanks(
  message: NormalizedMessage,
  tanks: string[],
  definitions: SensorDefinitions | undefined
): void {
  const reader = sensorReader(message, definitions);
  let total = 0;
  for (const name of tanks) {
    const value = name === CHANNEL_NAMES.fuel ? message.fuelLevel : reader.read(name);
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      message.fuelLevel = null;
      return;
    }
    total += value;
  }
  message.fuelLevel = Math.round(total * 100) / 100;
}
