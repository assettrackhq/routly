import type { ReportSpec } from '@routly/contract';
import { allowedOf } from '@routly/contract/plain';

import { eq } from 'drizzle-orm';
import { afterEach, expect, it } from 'vitest';
import { db } from '../db/client.js';
import { audit, dashboard, driver, ORG, savedReport, user } from '../db/schema.js';
import { saveAlert } from '../domain/alerts/index.js';
import { openAssistantReads } from './assistant.js';

const ACTOR = { id: 'assistant-person', name: 'Ana Example' };

const sessions: Array<Awaited<ReturnType<typeof openAssistantReads>>> = [];
afterEach(async () => {
  for (const session of sessions.splice(0)) await session.close();
});
async function start(role: 'owner' | 'operator' | 'viewer' = 'viewer') {
  await db
    .insert(user)
    .values({ ...ACTOR, email: 'assistant-person@example.com', role, passwordHash: '' })
    .onConflictDoUpdate({ target: user.id, set: { role } });
  const session = await openAssistantReads({
    ...ACTOR,
    role,
    orgId: ORG,
    actions: allowedOf(role),
  });
  sessions.push(session);
  return session;
}

it('offers guarded fleet reads, not writes or private or media tools', async () => {
  const session = await start();
  const names = session.tools.map((tool) => tool.name);
  expect(names).toContain('list_units');
  expect(names).not.toContain('send_command');
  expect(names).not.toContain('list_trips');
  expect(names).not.toContain('list_people');
  expect(names).not.toContain('get_settings');
  expect(names).not.toContain('show_player');
  expect(names).not.toContain('media_resources');
  expect(names).not.toContain('get_event');
  expect(names).not.toContain('list_events');
  expect(names).not.toContain('get_trip_thread');
  for (const name of ['list_commands', 'list_alerts', 'list_saved_reports'])
    expect(names).not.toContain(name);
  const denied = await session.call('send_command', {});
  expect(JSON.stringify(denied)).toContain('Tool send_command not found');
  const trip = (await session.call('list_trips', { unitId: 'outside-this-organisation' })) as {
    code?: string;
  };
  expect(trip).toMatchObject({ code: 'not_allowed' });
});

it('keeps driver-scoped reports out of provider reads, even for a person', async () => {
  const kept = { id: 'assistant-private-report' } as const;
  const query: ReportSpec = {
    source: 'events',
    window: { from: '2026-03-01', to: '2026-03-07' },
    driverIds: ['assistant-private-driver'],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
  };
  await db.insert(savedReport).values({
    ...kept,
    name: 'Private drivers',
    query,
    createdBy: ACTOR.id,
    createdByName: ACTOR.name,
  });
  const screen = {
    id: 'assistant-private-dashboard',
    name: 'Private drivers',
    definition: {
      widgets: [{ layout: { x: 0, y: 0, w: 6, h: 4 }, query, view: { kind: 'table' as const } }],
    },
  };
  await db.insert(dashboard).values(screen);
  const session = await start('owner');
  const reports = (await session.call('list_saved_reports', {})) as { code?: string };
  expect(reports).toMatchObject({ code: 'not_allowed' });
  const ran = await session.call('run_dashboard', { dashboardId: screen.id });
  expect(JSON.stringify(ran)).toContain('Driver selection needs drivers.read.');
  expect(JSON.stringify(ran)).not.toContain('assistant-private-driver');
});

it('removes driver scopes and alert destinations after a live demotion', async () => {
  await db.insert(driver).values({ id: 'assistant-alert-driver', name: 'Private Alert Driver' });
  const saved = await saveAlert(
    {
      name: 'Private assistant scope',
      level: 'high',
      trigger: { kind: 'speed', test: 'above', above: 1 },
      units: { unitIds: [], groupIds: [], driverIds: ['assistant-alert-driver'] },
      actions: [
        {
          kind: 'email',
          to: { userIds: [], roles: [], groupPeople: false },
          addresses: ['privacy-destination@example.com'],
          subject: 'Private destination',
          body: '',
        },
      ],
    },
    ACTOR,
    undefined,
    'owner',
  );
  if (!saved || 'error' in saved) throw new Error(saved?.error ?? 'missing alert fixture');
  const session = await start('owner');
  await db.update(user).set({ role: 'viewer' }).where(eq(user.id, 'assistant-person'));
  const asViewer = JSON.stringify(await session.call('list_alerts', {}));
  expect(asViewer).not.toContain('privacy-destination@example.com');
  expect(asViewer).not.toContain('assistant-alert-driver');
});

it('persists the person and removes authorization headers from audit arguments', async () => {
  const session = await start();
  const answer = (await session.call('list_units', {
    limited: 1,
    authorization: 'Bearer sk-fixture-never-log',
  })) as { isError?: boolean };
  expect(answer.isError).not.toBe(true);
  const [row] = (await db.select().from(audit)).filter((row) => row.action === 'assistant.read');
  expect(row).toMatchObject({ actorId: 'assistant-person', actorKind: 'person' });
  expect(JSON.stringify(row)).not.toContain('sk-fixture-never-log');
});

it('refuses forged private reads and writes with the live role', async () => {
  const session = await start('owner');
  expect(session.tools.map((tool) => tool.name)).toContain('list_dashboards');
  await db.update(user).set({ role: 'viewer' }).where(eq(user.id, 'assistant-person'));
  const before = (await db.select().from(audit)).filter(
    (row) => row.action === 'assistant.read',
  ).length;

  const secrets = (await session.call('get_settings', {})) as { code?: string };
  expect(secrets).toMatchObject({ code: 'not_allowed' });
  const forbidden = (await session.call('update_settings', { fleetName: 'Never write this' })) as {
    code?: string;
  };
  expect(forbidden).toMatchObject({ code: 'not_allowed' });
  expect(
    (await db.select().from(audit)).filter((row) => row.action === 'assistant.read').slice(before),
  ).toHaveLength(2);
});
