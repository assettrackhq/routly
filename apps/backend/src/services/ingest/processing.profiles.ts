import type { FastifyInstance } from 'fastify';
import type {
  AlertsProfile,
  EventConfigMap,
  GeofenceData,
  ScoringProfile,
} from 'fleet-telematics-engine';
import { prefetchConfigsForVehicles } from 'fleet-telematics-engine';

/**
 * The scoring profile for each vehicle. A failure here must not take the batch
 * down with it: an unreachable profile table means the fleet gets the shipped
 * defaults, which is what it had before the profiles existed. Trip profiles
 * left this batch read for the cached device index (#115).
 */
async function resolveScoringProfiles(
  fastify: FastifyInstance,
  vehicleIds: string[]
): Promise<Map<string, ScoringProfile> | undefined> {
  if (!fastify.analysisProfile) return undefined;

  try {
    const resolved = await fastify.analysisProfile.getProfiles('scoring', vehicleIds);
    return new Map([...resolved].map(([vehicleId, r]) => [vehicleId, r.config]));
  } catch (error) {
    fastify.log.warn({ err: error }, 'Scoring profile resolution failed; using defaults');
    return undefined;
  }
}

/**
 * The fleet's alert overrides for each vehicle.
 *
 * These sit between the global event type and the vehicle's own override, so a
 * fleet can set its speeding limit once instead of writing a row against every
 * vehicle it owns.
 */
async function resolveAlertProfiles(
  fastify: FastifyInstance,
  vehicleIds: string[]
): Promise<Map<string, AlertsProfile> | undefined> {
  if (!fastify.analysisProfile) return undefined;

  try {
    const resolved = await fastify.analysisProfile.getProfiles('alerts', vehicleIds);
    return new Map([...resolved].map(([vehicleId, r]) => [vehicleId, r.config]));
  } catch (error) {
    fastify.log.warn({ err: error }, 'Alert profile resolution failed; using event defaults');
    return undefined;
  }
}

export interface PrefetchedFleetConfig {
  geofences: Map<string, GeofenceData[]>;
  configs?: Map<string, EventConfigMap>;
  scoringProfiles?: Map<string, ScoringProfile>;
}

/**
 * Everything the calculators need to know about this fleet, fetched once per
 * batch rather than per message.
 *
 * The two config arguments to processMessagesBatch must not be `undefined` at
 * the live call site, which leaves ConfigLoader unbuilt and every
 * per-vehicle speed, idle and harsh override stranded in the database:
 * configurable in the schema, in the settings and in its own tests, and never
 * once read on the path that processes telemetry.
 */
export async function prefetchFleetConfig(
  fastify: FastifyInstance,
  vehicleIds: string[]
): Promise<PrefetchedFleetConfig> {
  const [geofences, alertLayers, scoringProfiles] = await Promise.all([
    fastify.geofenceConfig.loadGeofencesForVehicles(vehicleIds),
    resolveAlertProfiles(fastify, vehicleIds),
    resolveScoringProfiles(fastify, vehicleIds),
  ]);

  // Sequential rather than parallel with the rest: the merged event configs are
  // the event type with the fleet's alert overrides applied, so the overrides
  // have to be in hand first.
  const configs = fastify.eventConfig
    ? await prefetchConfigsForVehicles(vehicleIds, fastify.eventConfig, alertLayers)
    : undefined;

  return { geofences, configs, scoringProfiles };
}
