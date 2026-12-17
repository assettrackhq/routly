import type { Prisma } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import type {
  DriverSpan,
  EngineContext,
  EngineGeofenceShape,
  IntervalRecord,
  JobContext,
  StateWrite,
} from 'fleet-telematics-engine';
import { AnalysisProfileService } from '../analysis-config/AnalysisProfileService.js';
import {
  currentDeviceOf,
  deviceIdentitySelect,
  withDeviceIdentity,
  withDeviceWhere,
} from '../devices/identity.js';
import { resolveIdentWindows } from '../devices/identWindows.js';
import { remembered } from '../ingest/configCache.js';
import { resolveMappings } from '../sensors/mappings.js';
import { findSilences } from './telemetrySilences.js';

/**
 * Routly's side of the engine's ports. The engine speaks `deviceId`/`tenantId`;
 * here those are `Vehicle.id` and `Vehicle.organizationId`, and this file is
 * the only place that translation happens.
 */
export function routlyContext(fastify: FastifyInstance): EngineContext {
  const { prisma, cache, stateManager } = fastify;
  const profiles = new AnalysisProfileService(prisma, cache);

  return {
    log: fastify.log,
    profiles: ((kind, deviceIds) =>
      profiles.getProfiles(kind, deviceIds)) as EngineContext['profiles'],

    async geofences(tenantIds) {
      const loaded = await Promise.all(
        tenantIds.map(
          async (organizationId) =>
            [
              organizationId,
              await remembered(cache, 'geofences', organizationId, () =>
                prisma.geofence.findMany({
                  where: { organizationId, isActive: true },
                  select: {
                    id: true,
                    organizationId: true,
                    type: true,
                    geometry: true,
                    centerLat: true,
                    centerLon: true,
                    radius: true,
                  },
                })
              ),
            ] as const
        )
      );
      return new Map(loaded.filter(([, shapes]) => shapes.length > 0)) as Map<
        string,
        EngineGeofenceShape[]
      >;
    },

    async driverSpans(deviceIds, since) {
      const rows = await prisma.driverAssignment.findMany({
        where: {
          vehicleId: { in: deviceIds },
          // Overlapping the batch, not contained by it.
          OR: [{ endedAt: null }, { endedAt: { gte: since } }],
        },
        select: { vehicleId: true, driverId: true, beganAt: true, endedAt: true },
        orderBy: { beganAt: 'desc' },
      });
      const byVehicle = new Map<string, DriverSpan[]>();
      for (const row of rows) {
        const list = byVehicle.get(row.vehicleId) ?? [];
        list.push(row);
        byVehicle.set(row.vehicleId, list);
      }
      return byVehicle;
    },

    sensorDefinitions: () => resolveMappings(fastify),

    states: {
      getBatch: (names, deviceIds) => stateManager.getStatesBatch(names, deviceIds),
      setBatch: (writes: StateWrite[]) => stateManager.setStatesBatch(writes),
    },

    intervals: {
      async write(records) {
        if (records.length === 0) return;
        await prisma.activity.createMany({ data: records.map(toActivity), skipDuplicates: true });
      },
    },
  };
}

function toActivity(record: IntervalRecord): Prisma.ActivityCreateManyInput {
  const { tenantId, deviceId, metrics, ...rest } = record;
  return {
    ...rest,
    partition: rest.partition ?? undefined,
    organizationId: tenantId,
    vehicleId: deviceId,
    metrics: metrics as Prisma.InputJsonValue,
  };
}

/** The port the timer jobs and the admin backfill run on. */
export function routlyJobContext(fastify: FastifyInstance): JobContext {
  const { prisma } = fastify;
  const base = routlyContext(fastify);

  return {
    ...base,
    devices: {
      async tracked() {
        const rows = await prisma.vehicle.findMany({
          where: { archivedAt: null, ...withDeviceWhere({ ident: { not: null } }) },
          select: {
            ...currentDeviceOf(deviceIdentitySelect.select),
            id: true,
            organizationId: true,
          },
        });
        return rows
          .map(withDeviceIdentity)
          .map((v) => ({ deviceId: v.id, tenantId: v.organizationId, ident: v.ident }));
      },
      async get(deviceId) {
        const vehicle = await prisma.vehicle.findUnique({
          where: { id: deviceId },
          select: { id: true, organizationId: true },
        });
        return vehicle ? { deviceId: vehicle.id, tenantId: vehicle.organizationId } : null;
      },
      identWindows: (deviceId, from, to) => resolveIdentWindows(prisma, deviceId, from, to),
    },
    telemetry: {
      latestPositions: (idents) => fastify.telemetry.getLatestPositionsByIdentBulk(idents),
      range: (ident, from, to) => fastify.telemetry.getRange(ident, from, to),
      silences: (after, atLeastS) => findSilences(fastify.telemetry, after, atLeastS),
    },
    intervals: {
      write: base.intervals.write,
      async removeEngineWritten(deviceId, from, to) {
        const { count } = await prisma.activity.deleteMany({
          where: {
            vehicleId: deviceId,
            begin: { lte: to },
            OR: [{ end: null }, { end: { gte: from } }],
            // Only what the engine wrote; an event's activity carries a person's annotation.
            eventId: null,
          },
        });
        return count;
      },
    },
  };
}
