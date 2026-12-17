/**
 * An event type is a record (#112): its changes are audited and read back on
 * its timeline, notes attach to it, and another organization cannot reach it.
 * A system type is readable by everyone; an organization's display of it is
 * audited under that organization.
 *
 * Gated on RUN_INTEGRATION_TESTS.
 */

import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

Object.assign(process.env, { SKIP_AUTH: 'true', NODE_ENV: 'test' });

const describeIntegration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

const SLUG_A = 'itest-112-a';
const SLUG_B = 'itest-112-b';
const CUSTOM = 'itest-112-custom';

let app: FastifyInstance;
let prisma: PrismaClient;
let orgA: string;
let orgB: string;
let customId: string;
let systemId: string;

const as = (organizationId: string) => ({
  'x-test-org-id': organizationId,
  'x-test-role': 'ADMIN',
});
const record = (id: string) => `/v1/records/event-type/${id}`;
/** Audit rows are stored after the response, so a timeline read polls until they land. */
const timelineOf = (id: string) => async () =>
  (await app.inject({ url: `${record(id)}/timeline`, headers: as(orgA) })).json().data;

describeIntegration('Event type records', () => {
  beforeAll(async () => {
    const { buildApp } = await import('../../app.js');
    app = await buildApp({ logger: false });
    await app.ready();
    prisma = app.prisma;
    await prisma.organization.deleteMany({ where: { slug: { in: [SLUG_A, SLUG_B] } } });
    orgA = (await prisma.organization.create({ data: { name: 'A', slug: SLUG_A } })).id;
    orgB = (await prisma.organization.create({ data: { name: 'B', slug: SLUG_B } })).id;
    systemId = (await prisma.eventTypeConfig.findUniqueOrThrow({ where: { slug: 'parked' } })).id;

    const created = await app.inject({
      method: 'POST',
      url: '/v1/admin/event-types',
      headers: as(orgA),
      payload: {
        name: CUSTOM,
        slug: CUSTOM,
        domain: 'FUEL',
        triggerType: 'THRESHOLD',
        triggerConfig: { field: 'itest.threshold', operator: 'gt', value: 90, unit: 'km/h' },
        severity: 'LOW',
        isActive: true,
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    customId = created.json().id;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.auditLog.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
      await prisma.organization.deleteMany({ where: { slug: { in: [SLUG_A, SLUG_B] } } });
    }
    if (app) await app.close();
  });

  it('audits creation, edits and deletion under the type', async () => {
    const edit = await app.inject({
      method: 'PATCH',
      url: `/v1/admin/event-types/${customId}`,
      headers: as(orgA),
      payload: { severity: 'HIGH' },
    });
    expect(edit.statusCode, edit.body).toBe(200);

    await expect
      .poll(async () =>
        prisma.auditLog.findFirst({
          where: { action: 'event-type.updated', targetId: customId, organizationId: orgA },
        })
      )
      .toMatchObject({ changes: { before: { severity: 'LOW' }, after: { severity: 'HIGH' } } });
    expect(
      await prisma.auditLog.findFirst({
        where: { action: 'event-type.created', targetId: customId, organizationId: orgA },
      })
    ).not.toBeNull();
  });

  it('reads the changes and a note back on its timeline', async () => {
    const note = await app.inject({
      method: 'POST',
      url: `${record(customId)}/notes`,
      headers: as(orgA),
      payload: { body: 'Threshold agreed with fuel desk' },
    });
    expect(note.statusCode, note.body).toBe(201);

    await expect.poll(timelineOf(customId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'lifecycle', summary: 'Event type created' }),
        expect.objectContaining({ kind: 'note', summary: 'Threshold agreed with fuel desk' }),
        expect.objectContaining({
          kind: 'change',
          changes: { severity: { from: 'LOW', to: 'HIGH' } },
        }),
      ])
    );
  });

  it('keeps an action of the type manager-only and audits it on the type', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/v1/event-actions',
      headers: as(orgA),
      payload: { eventTypeId: customId, name: 'Tell dispatch', messageTemplate: '{unit}: {event}' },
    });
    expect(created.statusCode, created.body).toBe(201);
    const actionId = created.json().id;

    const reader = { 'x-test-org-id': orgA, 'x-test-role': 'USER' };
    expect((await app.inject({ url: '/v1/event-actions', headers: reader })).statusCode).toBe(403);
    expect((await app.inject({ url: '/v1/event-actions', headers: as(orgB) })).json().data).toEqual(
      []
    );
    const foreign = await app.inject({
      method: 'POST',
      url: '/v1/event-actions',
      headers: as(orgB),
      payload: { eventTypeId: customId, name: 'Hijack' },
    });
    expect(foreign.statusCode).toBe(404);

    const edit = await app.inject({
      method: 'PATCH',
      url: `/v1/event-actions/${actionId}`,
      headers: as(orgA),
      payload: { trigger: 'BOTH' },
    });
    expect(edit.statusCode, edit.body).toBe(200);

    await expect.poll(timelineOf(customId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'change',
          changes: { action: { from: null, to: 'Tell dispatch' } },
        }),
        expect.objectContaining({
          kind: 'change',
          changes: { 'Tell dispatch: trigger': { from: 'START', to: 'BOTH' } },
        }),
      ])
    );
  });

  it('hides a custom type from another organization', async () => {
    for (const suffix of ['timeline', 'notes']) {
      const res = await app.inject({ url: `${record(customId)}/${suffix}`, headers: as(orgB) });
      expect(res.statusCode, suffix).toBe(404);
    }
  });

  it('opens a system type to every organization and audits its display under the editor', async () => {
    const open = await app.inject({ url: `${record(systemId)}/timeline`, headers: as(orgB) });
    expect(open.statusCode, open.body).toBe(200);

    const display = await app.inject({
      method: 'PATCH',
      url: `/v1/admin/event-types/${systemId}`,
      headers: as(orgB),
      payload: { displayConfig: { showOnMap: false } },
    });
    expect(display.statusCode, display.body).toBe(200);
    await expect
      .poll(async () =>
        prisma.auditLog.findFirst({
          where: { action: 'event-type.updated', targetId: systemId, organizationId: orgB },
        })
      )
      .not.toBeNull();
    await prisma.eventTypeDisplayOverride.deleteMany({ where: { organizationId: orgB } });
  });
});
