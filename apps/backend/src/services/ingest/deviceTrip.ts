import type { FastifyInstance } from 'fastify';
import type { SensorDefinitions, TripSignals } from 'fleet-telematics-engine';
import { effectiveTripProfile, sensorReader, type TripProfile } from 'fleet-telematics-engine';
import type { NormalizedMessage } from '../../types/index.js';
import { loadMappingLadder, sharedDefinitionsFor } from '../sensors/mappings.js';
import { configuredProfiles } from './deviceProfiles.js';

/**
 * Trip detection as ingest needs it (#115), resolved with the cached device
 * index like the fuel module: one profile resolution for the fleet a minute,
 * and a trip settings write clears the cache.
 */
export interface DeviceTrip {
  /** Absent: the shipped defaults, which is what every unit ran on before. */
  trip?: TripProfile;
  /** The unit's own sensors trips read, by name; only names its definitions hold. */
  tripSensors?: { ignition?: string; privateUse?: string };
  /** Definitions to read them with, for a unit still on the shared mapping. */
  tripDefinitions?: SensorDefinitions;
}

interface TripVehicle {
  device?: { deviceType?: { protocol: string | null } | null } | null;
  id: string;
  organizationId: string;
  assetClass: string;
  /** The unit's compiled definitions; empty for a unit on the shared mapping. */
  definitions: SensorDefinitions;
  fromSensors: boolean;
}

/**
 * Each configured vehicle's trip profile and the sensors it reads. A chosen
 * sensor that is the ignition channel itself, or that the unit no longer has,
 * reads nothing extra: the message's own ignition stands, as it always has.
 */
export async function resolveDeviceTrip(
  fastify: FastifyInstance,
  vehicles: TripVehicle[]
): Promise<Map<string, DeviceTrip>> {
  const result = new Map<string, DeviceTrip>();
  const profiles = await configuredProfiles(
    fastify,
    'trip',
    vehicles.map((v) => v.id)
  );
  let ladder: Awaited<ReturnType<typeof loadMappingLadder>> | undefined;

  for (const vehicle of vehicles) {
    const configured = profiles.get(vehicle.id);
    if (!configured) continue;
    const trip = effectiveTripProfile(configured, vehicle.assetClass);
    const wanted = { ignition: trip.ignitionSensor, privateUse: trip.privateSensor };
    if (!wanted.ignition && !wanted.privateUse) {
      result.set(vehicle.id, { trip });
      continue;
    }

    let definitions = vehicle.definitions;
    if (!vehicle.fromSensors) {
      ladder ??= await loadMappingLadder(fastify);
      definitions = sharedDefinitionsFor(ladder, vehicle);
    }
    const tripSensors: NonNullable<DeviceTrip['tripSensors']> = {};
    if (wanted.ignition && Object.hasOwn(definitions, wanted.ignition)) {
      tripSensors.ignition = wanted.ignition;
    }
    if (wanted.privateUse && Object.hasOwn(definitions, wanted.privateUse)) {
      tripSensors.privateUse = wanted.privateUse;
    }
    const reads = Object.keys(tripSensors).length > 0;
    result.set(vehicle.id, {
      trip,
      ...(reads ? { tripSensors } : {}),
      ...(reads && !vehicle.fromSensors ? { tripDefinitions: definitions } : {}),
    });
  }
  return result;
}

/** A sensor reading as on or off; anything else is unknown. */
function asSwitch(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value !== 0;
  return null;
}

/** The unit's trip sensors read off one message. */
export function readTripSignals(
  message: NormalizedMessage,
  sensors: NonNullable<DeviceTrip['tripSensors']>,
  definitions: SensorDefinitions | undefined
): TripSignals {
  const reader = sensorReader(message, definitions);
  return {
    ...(sensors.ignition ? { ignition: asSwitch(reader.read(sensors.ignition)) } : {}),
    ...(sensors.privateUse ? { privateUse: asSwitch(reader.read(sensors.privateUse)) } : {}),
  };
}
