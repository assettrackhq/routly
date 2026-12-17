import { Prisma, type PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { effectiveFuelProfile, type FuelProfile } from 'fleet-telematics-engine';
import type { DailyUsage } from './rateNorm.js';

/**
 * The units in this set whose fuel module says consumption is by rate norm
 * (#114). An unpowered unit, or one with fuel off, is never on the norm.
 * Profiles that cannot be read leave every unit on its sensor, which is what
 * the pages showed before the module existed.
 */
export async function rateNormProfiles(
  fastify: FastifyInstance,
  vehicles: Array<{ id: string; assetClass?: string | null }>
): Promise<Map<string, FuelProfile>> {
  const result = new Map<string, FuelProfile>();
  if (vehicles.length === 0 || !fastify.analysisProfile) return result;
  let resolved: Map<string, { config: FuelProfile }>;
  try {
    resolved = await fastify.analysisProfile.getProfiles(
      'fuel',
      vehicles.map((v) => v.id)
    );
  } catch (error) {
    fastify.log.warn({ err: error }, 'Fuel profile resolution failed; consumption by sensor');
    return result;
  }
  for (const v of vehicles) {
    const profile = effectiveFuelProfile(resolved.get(v.id)?.config, v.assetClass);
    if (profile.enabled && profile.consumptionMethod === 'rate') result.set(v.id, profile);
  }
  return result;
}

interface UsageRow {
  vehicle_id: string;
  day: string;
  value: number | string | null;
}

/**
 * Trip distance and idle seconds per vehicle per UTC day. A trip counts to
 * the day it started, as the trip log and the level-based fallback count it;
 * idling to the day its interval closed.
 */
export async function queryNormUsage(
  prisma: PrismaClient,
  vehicleIds: string[],
  from: Date,
  to: Date
): Promise<Map<string, DailyUsage>> {
  const usage = new Map<string, DailyUsage>();
  if (vehicleIds.length === 0) return usage;
  const ids = Prisma.join(vehicleIds.map((id) => Prisma.sql`${id}::uuid`));

  const [trips, idles] = await Promise.all([
    prisma.$queryRaw<UsageRow[]>`
      SELECT "vehicle_id" AS vehicle_id,
        to_char(date_trunc('day', "began_at" AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
        SUM("distance_m") / 1000.0 AS value
      FROM "activity"
      WHERE "kind" = 'trip' AND "ended_at" IS NOT NULL
        AND "vehicle_id" IN (${ids}) AND "began_at" >= ${from} AND "began_at" <= ${to}
      GROUP BY 1, 2`,
    prisma.$queryRaw<UsageRow[]>`
      SELECT "vehicle_id" AS vehicle_id,
        to_char(date_trunc('day', timestamp AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
        SUM((data->>'duration')::numeric) AS value
      FROM "event"
      WHERE "vehicle_id" IN (${ids}) AND type = 'IDLE_END'
        AND timestamp >= ${from} AND timestamp <= ${to}
      GROUP BY 1, 2`,
  ]);

  const day = (vehicleId: string, key: string) => {
    const days = usage.get(vehicleId) ?? new Map();
    usage.set(vehicleId, days);
    const entry = days.get(key) ?? { distanceKm: 0, idleSeconds: 0 };
    days.set(key, entry);
    return entry;
  };
  for (const row of trips) day(row.vehicle_id, row.day).distanceKm += Number(row.value ?? 0);
  for (const row of idles) day(row.vehicle_id, row.day).idleSeconds += Number(row.value ?? 0);
  return usage;
}
