import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';
import { db } from '../db/client.js';
import { withOrg } from '../db/org.js';
import { alert, audit, dashboard, driver, ORG, savedReport, user } from '../db/schema.js';
import { saveAlert } from '../domain/alerts/index.js';
import { readSettings } from '../domain/settings/index.js';
import { openAssistantReads } from './assistant.js';
import { NOT_FOR_PROVIDER } from './caller.js';
import { READS } from './tools/index.js';

const ACTOR = { id: 'assistant-person', name: 'Ana Example' };
const sessions: Session[] = [];
type Session = Awaited<ReturnType<typeof openAssistantReads>>;
afterEach(() => {
  vi.restoreAllMocks();
  return Promise.all(sessions.splice(0).map((session) => session.close()));
});
const demote = (role: 'viewer') => db.update(user).set({ role }).where(eq(user.id, ACTOR.id));
async function start(role: 'owner' | 'operator' | 'viewer' = 'viewer', signal?: AbortSignal) {
  await db
    .insert(user)
    .values({ ...ACTOR, email: 'assistant-person@example.com', role, passwordHash: '' })
    .onConflictDoUpdate({ target: user.id, set: { role } });
  const session = await openAssistantReads({ ...ACTOR, role, orgId: ORG }, signal);
  return sessions[sessions.push(session) - 1]!;
}
const denied = (session: Session, name: string, args = {}) =>
  expect(session.call(name, args), name).resolves.toMatchObject({ code: 'not_allowed' });
it('cancels an active MCP fleet read without poisoning a fresh session', async () => {
  const controller = new AbortController();
  const session = await start('viewer', controller.signal);
  let entered!: () => void;
  const running = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const read = vi.spyOn(READS.list_units!, 'run').mockImplementationOnce(async () => {
    entered();
    await new Promise(() => {});
    return { content: [] };
  });
  const request = session.call('list_units', {});
  await running;
  controller.abort();
  await expect(request).rejects.toMatchObject({ code: -32001 });
  read.mockRestore();
  expect(await (await start()).call('list_units', {})).toHaveProperty('rows', expect.any(Array));
});
it('offers guarded fleet reads, not writes or private or media tools', async () => {
  const session = await start();
  const names = session.tools.map(({ name }) => name);
  expect(names).toContain('list_units');
  for (const name of [...NOT_FOR_PROVIDER, 'send_command']) expect(names, name).not.toContain(name);
  expect(JSON.stringify(await session.call('send_command', {}))).toContain(
    'Tool send_command not found',
  );
  await denied(session, 'list_trips', { unitId: 'outside-this-organisation' });
});
it('keeps driver-scoped reports out of provider reads, even for a person', async () => {
  const query = {
    source: 'events' as const,
    window: { from: '2026-03-01', to: '2026-03-07' },
    driverIds: ['assistant-private-driver'],
    metrics: [{ field: 'events' as const, agg: 'sum' as const, as: 'events' }],
  };
  await db.insert(savedReport).values({
    id: 'assistant-private-report',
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
  await denied(session, 'list_saved_reports');
  const ran = JSON.stringify(await session.call('run_dashboard', { dashboardId: screen.id }));
  expect(ran).toContain('Driver selection needs drivers.read.');
  expect(ran).not.toContain('assistant-private-driver');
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
  await demote('viewer');
  const asViewer = JSON.stringify(await session.call('list_alerts', {}));
  expect(asViewer).not.toContain('privacy-destination@example.com');
  expect(asViewer).not.toContain('assistant-alert-driver');
});
it('simulates the checked saved alert, not a later private revision', async () => {
  const saved = await saveAlert(
    {
      name: 'Assistant saved preview',
      level: 'high',
      trigger: { kind: 'speed', test: 'above', above: 1 },
      actions: [{ kind: 'task', assignee: null, note: '' }],
    },
    ACTOR,
    undefined,
    'owner',
  );
  if (!saved || 'error' in saved) throw new Error(saved?.error ?? 'missing saved alert');
  const alerts = await import('../domain/alerts/index.js');
  let entered!: () => void;
  const authorized = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let release!: () => void;
  const edited = new Promise<void>((resolve) => {
    release = resolve;
  });
  const simulation = vi.spyOn(alerts, 'testAlert').mockImplementationOnce(async () => {
    entered();
    await edited;
    return { from: '', to: '', firings: [], total: 0, more: false };
  });
  const session = await start('owner');
  const reading = session.call('test_alert', { alertId: saved.id, unitId: 'unused', days: 1 });
  await authorized;
  await db
    .update(alert)
    .set({ units: { unitIds: [], groupIds: [], driverIds: ['private-after-check'] } })
    .where(eq(alert.id, saved.id));
  release();
  const answer = await reading;
  const held = simulation.mock.calls[0]?.[4];
  expect(held).toMatchObject({ id: saved.id, name: 'Assistant saved preview' });
  expect(held?.units).toEqual({ unitIds: [], groupIds: [] });
  expect(JSON.stringify(answer)).not.toContain('private-after-check');
  await denied(session, 'test_alert', { alertId: saved.id, unitId: 'unused', days: 1 });
  expect(simulation).toHaveBeenCalledTimes(1);
});

it('persists only the person, tool and refusal, never tool-argument values', async () => {
  const session = await start();
  const answer = (await session.call('list_events', {
    q: 'A fleet name quoted from the question',
    authorization: 'Bearer sk-fixture-never-log',
  })) as { isError?: boolean };
  expect(answer.isError).not.toBe(true);
  const row = (await db.select().from(audit).where(eq(audit.action, 'assistant.read'))).at(-1);
  expect(row).toMatchObject({
    actorId: ACTOR.id,
    actorKind: 'person',
    detail: { tool: 'list_events' },
  });
  expect(row!.detail).not.toHaveProperty('args');
  await session.call('zone_visits', { zoneId: 'A fleet name from Question-TARGET-123' });
  const calls = await db.select().from(audit).where(eq(audit.action, 'assistant.read'));
  expect(JSON.stringify(calls)).not.toContain('Question-TARGET-123');
  expect(calls.at(-1)).toMatchObject({ target: '', detail: { tool: 'zone_visits' } });
  for (const value of ['A fleet name quoted from the question', 'sk-fixture-never-log'])
    expect(JSON.stringify(row)).not.toContain(value);
});
it('offers a role-held write only as a proposal and runs nothing before confirmation', async () => {
  const before = (await withOrg(ORG, () => readSettings())).fleetName;
  const session = await start('owner');
  expect(session.tools.map((tool) => tool.name)).toContain('update_settings');
  const answer = await session.call('update_settings', { fleetName: 'Never write this' });
  expect(answer).toMatchObject({ proposed: true, proposalId: expect.any(String) });
  expect(session.proposals).toHaveLength(1);
  expect((await withOrg(ORG, () => readSettings())).fleetName).toBe(before);
  const rows = await db.select().from(audit);
  expect(rows.some((row) => row.action === 'assistant.propose')).toBe(true);
  expect(JSON.stringify(rows)).not.toContain('Never write this');
  const viewer = await start('viewer');
  expect(viewer.tools.map((tool) => tool.name)).not.toContain('update_settings');
  await denied(viewer, 'update_settings', { fleetName: 'Never write this' });
});
it('refuses forged private reads and writes with the live role', async () => {
  const session = await start('owner');
  expect(session.tools.map((tool) => tool.name)).toContain('list_dashboards');
  await demote('viewer');
  const before = await db.select().from(audit).where(eq(audit.action, 'assistant.read'));
  await denied(session, 'get_settings');
  await denied(session, 'update_settings', { fleetName: 'Never write this' });
  const after = await db.select().from(audit).where(eq(audit.action, 'assistant.read'));
  expect(after.length - before.length).toBe(2);
});
