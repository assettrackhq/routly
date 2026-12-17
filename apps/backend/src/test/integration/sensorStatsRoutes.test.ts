/**
 * Sensor statistics on the record lists (#265): the trips list and the events
 * journal answer the statistics they are asked for, only those, and only on
 * the rows the caller's vehicle grants already let through.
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
let scopedUserId: string;

// Recent, not a fixed date: ClickHouse's TTL drops points older than its retention within seconds.
const DAY = 86_400_000;
const BASE = (Math.floor(Date.now() / DAY) - 3) * DAY + 6 * 3_600_000;
const at = (minutes: number) => new Date(BASE + minutes * 60_000);
const IDENTS = ['stats-route-truck', 'stats-route-van'];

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
    fuelLevel: 60 - minutes,
    rawData,
  } as unknown as NormalizedMessage;
}

async function get(url: string, as = headers()) {
  const response = await app.inject({ method: 'GET', url, headers: as });
  return { status: response.statusCode, body: response.json() };
}

describeIntegration('Sensor statistics on trips and the events journal', () => {
  beforeAll(async () => {
    const { buildApp } = await import('../../app.js');
    app = await buildApp({ logger: false });
    await app.ready();
    prisma = app.prisma;

    const org = await prisma.organization.upsert({
      where: { slug: 'test-sensor-stats-routes' },
      update: {},
      create: { name: 'Sensor Stats', slug: 'test-sensor-stats-routes' },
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
          { type: 'fuel_level', name: 'fuelLevel', parameter: 'fuel', unit: 'L' },
          { type: 'fuel_consumed', name: 'burnt', parameter: 'fc', unit: 'L' },
          { type: 'door', name: 'door', parameter: 'door', config: { mode: 'digital' } },
        ].map((sensor) => ({ ...sensor, organizationId: orgId, vehicleId: vehicle.id })),
      });
      return vehicle.id;
    };
    truckId = await unit('Truck', IDENTS[0]);
    vanId = await unit('Van', IDENTS[1]);

    await prisma.telemetry.deleteMany({ where: { ident: { in: IDENTS } } });
    await app.telemetry.insertBatch([
      point(IDENTS[0], 0, { fc: 100, door: 0 }),
      point(IDENTS[0], 1, { fc: 104, door: 1 }),
      point(IDENTS[0], 2, { fc: 109, door: 0 }),
      point(IDENTS[1], 0, { fc: 7 }),
      point(IDENTS[1], 3, { fc: 9 }),
    ]);

    await tripRows(prisma).createMany({
      data: [truckId, vanId].map((vehicleId) => ({
        organizationId: orgId,
        vehicleId,
        startTime: at(0),
        endTime: at(3),
        distance: 10,
        duration: 180,
        maxSpeed: 50,
        avgSpeed: 40,
      })),
    });
    await prisma.activity.create({
      data: { organizationId: orgId, vehicleId: truckId, type: 'idle', begin: at(1), end: at(2) },
    });

    const scoped = await prisma.user.create({
      data: {
        email: 'scoped@sensor-stats.test',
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
    await prisma.activity.deleteMany({ where: { vehicleId: { in: [truckId, vanId] } } });
    await tripRows(prisma).deleteMany({ where: { vehicleId: { in: [truckId, vanId] } } });
    await prisma.userVehicleGrant.deleteMany({ where: { organizationId: orgId } });
    await prisma.user.deleteMany({ where: { id: scopedUserId } });
    await prisma.vehicle.deleteMany({ where: { organizationId: orgId } });
    await prisma.organization.delete({ where: { id: orgId } });
    if (app) await app.close();
  });

  it('adds exactly the requested statistics to each trip', async () => {
    const { status, body } = await get(
      '/v1/trips?sensorStats=fuel_consumed.delta,fuel_level.initial,door.timeOn,temperature.max'
    );
    expect(status).toBe(200);
    const byVehicle = new Map(
      body.data.map((trip: { vehicleId: string; sensorStats: unknown }) => [
        trip.vehicleId,
        trip.sensorStats,
      ])
    );
    expect(byVehicle.get(truckId)).toEqual({
      'fuel_consumed.delta': { value: 9, unit: 'L' },
      'fuel_level.initial': { value: 60, unit: 'L' },
      'door.timeOn': { value: 60, unit: 's' },
      // The unit has no temperature sensor.
      'temperature.max': { value: null, unit: null },
    });
    expect(byVehicle.get(vanId)).toMatchObject({ 'fuel_consumed.delta': { value: 2, unit: 'L' } });
  });

  it('leaves the field out when nothing is asked, and refuses a statistic that does not exist', async () => {
    const plain = await get('/v1/trips');
    expect(plain.body.data[0]).not.toHaveProperty('sensorStats');
    expect((await get('/v1/trips?sensorStats=door.max')).status).toBe(400);
  });

  it('reads only the trips the caller is granted', async () => {
    const { body } = await get('/v1/trips?sensorStats=fuel_consumed.delta', scopedHeaders());
    expect(body.data.map((trip: { vehicleId: string }) => trip.vehicleId)).toEqual([vanId]);
    expect(body.data[0].sensorStats['fuel_consumed.delta'].value).toBe(2);
  });

  it('adds them to journal rows over each row’s own window', async () => {
    const { status, body } = await get(
      `/v1/events/journal?vehicleId=${truckId}&types=idle&sensorStats=fuel_consumed.delta,door.timeOn`
    );
    expect(status).toBe(200);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].sensorStats).toEqual({
      'fuel_consumed.delta': { value: 5, unit: 'L' },
      'door.timeOn': { value: 60, unit: 's' },
    });

    const scoped = await get(
      `/v1/events/journal?vehicleId=${truckId}&types=idle&sensorStats=door.timeOn`,
      scopedHeaders()
    );
    expect(scoped.body.data).toEqual([]);
  });
});
