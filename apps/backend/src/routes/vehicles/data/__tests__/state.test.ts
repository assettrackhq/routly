import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { vehicleStateResponses } from '../responses.js';
import { buildApp, message, VEHICLE, withoutAdminBypass } from './app.js';

/**
 * The live state of one vehicle: the sensors anyone may read, and the raw
 * message that only a manager may.
 */

const now = Date.now();
const ago = (seconds: number) => new Date(now - seconds * 1000).toISOString();

const MESSAGES = [
  message(ago(5), {
    speed: 54,
    ignition: 1,
    fuel_level: 212.5,
    external_voltage: 27.9,
    sensors: { 'can.engine.rpm': 1450, 'gsm.operator.code': 26001 },
  }),
  // The door is reported on change only, so the newest message lacks it.
  message(ago(600), { speed: 40, ignition: 1, sensors: { din2: 1 } }),
];

const DEFINITIONS = {
  engineRpm: {
    type: 'measurement' as const,
    sources: ['can.engine.rpm'],
    unit: 'rpm',
    scale: 1,
    offset: 0,
    extend: false,
  },
  doorOpen: { type: 'digital' as const, sources: ['din2'], invert: false },
};

describe('GET /v1/vehicles/:id/state', () => {
  let restore: () => void;
  beforeEach(() => {
    restore = withoutAdminBypass();
  });
  afterEach(() => restore());

  it('names every sensor with its value, unit, source and freshness', async () => {
    const { app } = buildApp({ role: 'USER', messages: MESSAGES, definitions: DEFINITIONS });
    const res = await app.inject({ url: `/v1/vehicles/${VEHICLE}/state` });
    const body = res.json();

    expect(res.statusCode).toBe(200);
    expect(vehicleStateResponses.check[200].safeParse(body).success).toBe(true);
    expect(body.status).toBe('moving');
    expect(body.place).toEqual({ label: 'Puławska 1, Warszawa', source: 'address' });
    expect(body.position).toMatchObject({ speed: 54, altitude: 110, satellites: 12 });

    const byKey = Object.fromEntries(body.sensors.map((s: { key: string }) => [s.key, s]));
    expect(byKey.fuelLevel).toMatchObject({
      kind: 'channel',
      value: 212.5,
      unit: 'L',
      source: 'fuel.level',
    });
    expect(byKey.engineRpm).toMatchObject({
      kind: 'mapped',
      value: 1450,
      unit: 'rpm',
      source: 'can.engine.rpm',
    });
    // Found one message back, and dated by that message rather than the newest.
    expect(byKey.doorOpen).toMatchObject({ value: true, updatedAt: ago(600), source: 'din2' });
  });

  it('leaves raw out for a USER, not even as null', async () => {
    const { app } = buildApp({ role: 'USER', messages: MESSAGES });
    const body = (await app.inject({ url: `/v1/vehicles/${VEHICLE}/state` })).json();

    expect(body).not.toHaveProperty('raw');
  });

  it('gives a MANAGER every parameter of the last message', async () => {
    const { app } = buildApp({ role: 'MANAGER', messages: MESSAGES });
    const body = (await app.inject({ url: `/v1/vehicles/${VEHICLE}/state` })).json();

    expect(vehicleStateResponses.check[200].safeParse(body).success).toBe(true);
    expect(body.raw.timestamp).toBe(ago(5));
    expect(body.raw.params).toEqual({ 'can.engine.rpm': 1450, 'gsm.operator.code': 26001 });
    expect(body.raw.columns).toMatchObject({
      speed: 54,
      fuel_level: 212.5,
      external_voltage: 27.9,
    });
    expect(body.raw.columns).not.toHaveProperty('ident');
  });

  it('starts the recent window at the allocation, not an hour back', async () => {
    const allocatedAt = new Date(now - 120 * 1000);
    const { app, messageCalls } = buildApp({
      role: 'MANAGER',
      messages: MESSAGES,
      allocatedAt,
    });
    const res = await app.inject({ url: `/v1/vehicles/${VEHICLE}/state` });

    expect(res.statusCode).toBe(200);
    expect(messageCalls[0].from).toEqual(allocatedAt);
  });

  it('shows nothing for a tracker whose last message predates the allocation', async () => {
    const { app, messageCalls } = buildApp({
      role: 'MANAGER',
      messages: MESSAGES,
      allocatedAt: new Date(now + 1000),
    });
    const res = await app.inject({ url: `/v1/vehicles/${VEHICLE}/state` });
    const body = res.json();

    expect(res.statusCode).toBe(200);
    expect(vehicleStateResponses.check[200].safeParse(body).success).toBe(true);
    expect(body.position).toBeNull();
    expect(body.sensors).toEqual([]);
    expect(body.raw).toBeNull();
    expect(body.status).toBe('offline');
    expect(messageCalls).toEqual([]);
  });

  it('reports no ignition for a trailer wired into the tractor', async () => {
    const trailer = [message(ago(5), { ignition: 1, speed: 0 })];
    const { app } = buildApp({ role: 'USER', assetClass: 'UNPOWERED', messages: trailer });
    const body = (await app.inject({ url: `/v1/vehicles/${VEHICLE}/state` })).json();

    expect(body.sensors.map((s: { key: string }) => s.key)).not.toContain('ignition');
    expect(body.status).toBe('parked');
  });

  it('dates a moving vehicle from its open trip', async () => {
    const begin = new Date(now - 45 * 60_000);
    const { app } = buildApp({ role: 'USER', messages: MESSAGES, openActivity: { begin } });
    const body = (await app.inject({ url: `/v1/vehicles/${VEHICLE}/state` })).json();

    expect(body.statusSince).toBe(begin.toISOString());
  });

  it('answers offline with nothing to show for a vehicle that never reported', async () => {
    const { app } = buildApp({ role: 'MANAGER' });
    const body = (await app.inject({ url: `/v1/vehicles/${VEHICLE}/state` })).json();

    expect(body).toMatchObject({
      status: 'offline',
      lastSeen: null,
      position: null,
      sensors: [],
      raw: null,
    });
  });
});
