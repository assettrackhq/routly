/**
 * Instants survive a database whose time zone is not UTC.
 *
 * `@prisma/adapter-pg` sends a Date as UTC wall-clock text with no offset
 * (`2026-03-01 00:00:00`), and Postgres reads offset-less text in the
 * session's TimeZone. On a server configured for Europe/Warsaw — Homebrew's
 * default on a Polish Mac, anybody's own install — every timestamp was stored
 * two hours early. Prisma hid it by dropping the offset again on the way out,
 * so only hand-written SQL saw it: `AT TIME ZONE 'UTC'`, `now()`, `date_bin`.
 *
 * Run it against a non-UTC server to mean anything:
 * `ALTER DATABASE … SET timezone = 'Europe/Warsaw'`.
 */

import type { PrismaClient } from '@prisma/client';
import { toIsoUtc } from 'fleet-telematics-engine';
import { createPostgresTelemetryStore } from 'fleet-telematics-engine/postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '../../lib/prismaClient.js';
import { prismaSqlClient } from '../../plugins/telemetry/prismaSqlClient.js';
import type { NormalizedMessage } from '../../types/index.js';

process.env.NODE_ENV = 'test';

const describeIntegration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

const IDENT = 'pg-telemetry-timezone';
const AT = new Date('2026-03-01T10:00:00.000Z');

describeIntegration('Postgres time zone', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
    prisma = createPrismaClient();
    await prisma.$connect();
    await prisma.telemetry.deleteMany({ where: { ident: IDENT } });
  });

  afterAll(async () => {
    await prisma.telemetry.deleteMany({ where: { ident: IDENT } });
    await prisma.$disconnect();
  });

  it('runs every session in UTC, whatever the server is set to', async () => {
    const [row] = await prisma.$queryRaw<{ TimeZone: string }[]>`SHOW TimeZone`;
    expect(row.TimeZone).toBe('UTC');
  });

  it('stores the instant it was given, as raw SQL reads it', async () => {
    const telemetry = createPostgresTelemetryStore({
      sql: prismaSqlClient(prisma),
      logger: console,
    });
    await telemetry.insert({
      ident: IDENT,
      timestamp: AT,
      lat: 59.3,
      lon: 18,
      speed: 0,
      course: 0,
    } as unknown as NormalizedMessage);

    const [row] = await prisma.$queryRaw<{ utc: string; epoch: number }[]>`
      SELECT to_char(timestamp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS utc,
             extract(epoch FROM timestamp)::float8 AS epoch
      FROM telemetry WHERE ident = ${IDENT}`;
    expect(row.utc).toBe(AT.toISOString());
    expect(row.epoch * 1000).toBe(AT.getTime());

    // And the store's own read, which hands back ClickHouse-shaped UTC text.
    const [latest] = await telemetry.getRange(
      IDENT,
      new Date(AT.getTime() - 1),
      new Date(AT.getTime() + 1)
    );
    expect(toIsoUtc(latest.timestamp)).toBe(AT.toISOString());
  });
});
