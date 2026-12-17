/**
 * Sensor statistics on the trip detail (#269): `GET /v1/trips/:id` answers
 * the same `sensorStats` the list does, in the same shape and with the same
 * values for the same trip, and only behind the detail's vehicle-grant guard.
 */

import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NormalizedMessage } from '../../types/index.js';
import { installed } from '../deviceRows.js';
import { tripRows } from '../tripRows.js';

process.env.SKIP_AUTH = 'true';
process.env.NODE_ENV = 'test';
process.env.CLICKHOUSE_MOCK = 'false';

const describeIntegration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

let app: FastifyInstance;
let prisma: PrismaClient;
let orgId: string;
let truckId: string;
let vanId: string;
let truckTripId: string;
let vanTripId: string;
let scopedUserId: string;

// Recent, not a fixed date: ClickHouse's TTL drops points older than its retention within seconds.
const DAY = 86_400_000;
const BASE = (Math.floor(Date.now() / DAY) - 3) * DAY + 6 * 3_600_000;
const at = (minutes: number) => new Date(BASE + minutes * 60_000);
const IDENTS = ['detail-stats-truck', 'detail-stats-van'];
const KEYS = 'fuel_consumed.delta,door.timeOn,temperature.max';

const headers = () => ({ 'x-test-org-id': orgId, 'x-test-role': 'ADMIN' });
const scopedHeaders = () => ({
  'x-test-org-id': orgId,
  'x-test-user-id': scopedUserId,
  'x-test-role': 'USER',
});

function point(ident: string, minutes: number, rawData: Record<string, unknown>) {
  return {
    ident,
    timestamp: at(minutes),
    lat: 59.3,
    lon: 18.0,
    speed: 40,
    course: 0,
    ignition: true,
    rawData,
  } as unknown as NormalizedMessage;
}

async function get(url: string, as = headers()) {
  const response = await app.inject({ method: 'GET', url, headers: as });
  return { status: response.statusCode, body: response.json() };
}

describeIntegration('Sensor statistics on the trip detail', () => {
  beforeAll(async () => {
    const { buildApp } = await import('../../app.js');
    app = await buildApp({ logger: false });
    await app.ready();
    prisma = app.prisma;

    const org = await prisma.organization.upsert({
      where: { slug: 'test-trip-detail-stats' },
      update: {},
      create: { name: 'Trip Detail Stats', slug: 'test-trip-detail-stats' },
    });
    orgId = org.id;

    const unit = async (name: string, ident: string) => {
      const vehicle = await prisma.vehicle.create({
        data: {
          ...installed(orgId, { ident }),
          name,
          plateNumber: name,
          organizationId: orgId,
          ownSensors: true,
        },
      });
      await prisma.sensor.createMany({
        data: [
          { type: 'fuel_consumed', name: 'burnt', parameter: 'fc', unit: 'L' },
          { type: 'door', name: 'door', parameter: 'door', config: { mode: 'digital' } },
        ].map((sensor) => ({ ...sensor, organizationId: orgId, vehicleId: vehicle.id })),
      });
      const trip = await tripRows(prisma).create({
        data: {
          organizationId: vehicle.organizationId,
          vehicleId: vehicle.id,
          startTime: at(0),
          endTime: at(3),
          distance: 10,
          duration: 180,
          maxSpeed: 50,
          avgSpeed: 40,
        },
      });
      return [vehicle.id, trip.id];
    };
    [truckId, truckTripId] = await unit('Truck', IDENTS[0]);
    [vanId, vanTripId] = await unit('Van', IDENTS[1]);

    await prisma.telemetry.deleteMany({ where: { ident: { in: IDENTS } } });
    await app.telemetry.insertBatch([
      point(IDENTS[0], 0, { fc: 100, door: 0 }),
      point(IDENTS[0], 1, { fc: 104, door: 1 }),
      point(IDENTS[0], 2, { fc: 109, door: 0 }),
      point(IDENTS[1], 0, { fc: 7 }),
      point(IDENTS[1], 3, { fc: 9 }),
    ]);

    const scoped = await prisma.user.create({
      data: {
        email: 'scoped@trip-detail-stats.test',
        name: 'Scoped',
        organizationId: orgId,
        role: 'USER',
      },
    });
    scopedUserId = scoped.id;
    await prisma.userVehicleGrant.create({
      data: { userId: scopedUserId, vehicleId: vanId, organizationId: orgId },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.telemetry.deleteMany({ where: { ident: { in: IDENTS } } });
    await tripRows(prisma).deleteMany({ where: { vehicleId: { in: [truckId, vanId] } } });
    await prisma.userVehicleGrant.deleteMany({ where: { organizationId: orgId } });
    await prisma.user.deleteMany({ where: { id: scopedUserId } });
    await prisma.vehicle.deleteMany({ where: { organizationId: orgId } });
    await prisma.organization.delete({ where: { id: orgId } });
    if (app) await app.close();
  });

  it('answers the requested statistics over the trip, as the list does for it', async () => {
    const detail = await get(`/v1/trips/${truckTripId}?sensorStats=${KEYS}`);
    expect(detail.status).toBe(200);
    expect(detail.body.sensorStats).toEqual({
      'fuel_consumed.delta': { value: 9, unit: 'L' },
      'door.timeOn': { value: 60, unit: 's' },
      // The unit has no temperature sensor.
      'temperature.max': { value: null, unit: null },
    });

    const list = await get(`/v1/trips?vehicleId=${truckId}&sensorStats=${KEYS}`);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].sensorStats).toEqual(detail.body.sensorStats);
  });

  it('leaves the field out when nothing is asked, and refuses a statistic that does not exist', async () => {
    const plain = await get(`/v1/trips/${truckTripId}`);
    expect(plain.status).toBe(200);
    expect(plain.body).not.toHaveProperty('sensorStats');
    expect((await get(`/v1/trips/${truckTripId}?sensorStats=door.max`)).status).toBe(400);
  });

  it('answers a grant-restricted user only for the vehicles they are granted', async () => {
    const granted = await get(
      `/v1/trips/${vanTripId}?sensorStats=fuel_consumed.delta`,
      scopedHeaders()
    );
    expect(granted.status).toBe(200);
    expect(granted.body.sensorStats).toEqual({ 'fuel_consumed.delta': { value: 2, unit: 'L' } });

    const other = await get(
      `/v1/trips/${truckTripId}?sensorStats=fuel_consumed.delta`,
      scopedHeaders()
    );
    expect(other.status).toBe(404);
    expect(other.body).not.toHaveProperty('sensorStats');
  });
});
