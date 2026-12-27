import { allowedOf } from '@routly/contract/plain';
import { afterEach, expect, it, vi } from 'vitest';
import { ORG } from '../db/schema.js';
import { openAssistantReads } from './assistant.js';

const sessions: Array<Awaited<ReturnType<typeof openAssistantReads>>> = [];
afterEach(async () => {
  for (const session of sessions.splice(0)) await session.close();
});
async function start(role: 'owner' | 'operator' | 'viewer' = 'viewer') {
  const { db } = await import('../db/client.js');
  const { user } = await import('../db/schema.js');
  await db
    .insert(user)
    .values({
      id: 'assistant-person',
      email: 'assistant-person@example.com',
      name: 'Ana Example',
      role,
      passwordHash: 'fixture not a login',
    })
    .onConflictDoUpdate({ target: user.id, set: { role } });
  const session = await openAssistantReads({
    id: 'assistant-person',
    name: 'Ana Example',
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
  expect(names).not.toContain('list_people');
  expect(names).not.toContain('get_settings');
  expect(names).not.toContain('show_player');
  expect(names).not.toContain('media_resources');
  const denied = await session.call('send_command', {});
  expect(JSON.stringify(denied)).toContain('Tool send_command not found');
});

it('persists the person and removes authorization headers from audit arguments', async () => {
  const { db } = await import('../db/client.js');
  const { audit } = await import('../db/schema.js');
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

it('reads the live role again for later calls and refuses a forged private read', async () => {
  const session = await start('owner');
  expect(session.tools.map((tool) => tool.name)).toContain('list_dashboards');
  const { db } = await import('../db/client.js');
  const { user } = await import('../db/schema.js');
  const { eq } = await import('drizzle-orm');
  await db.update(user).set({ role: 'viewer' }).where(eq(user.id, 'assistant-person'));
  const { audit } = await import('../db/schema.js');
  const before = (await db.select().from(audit)).filter(
    (row) => row.action === 'assistant.read',
  ).length;
  const checked = vi.spyOn(await import('./caller.js'), 'guard');
  const allowed = (await session.call('list_dashboards', {})) as { rows?: unknown[] };
  expect(allowed.rows).toEqual([]);
  expect(checked).toHaveBeenCalledWith(
    'report.run',
    expect.objectContaining({
      person: expect.objectContaining({ role: 'viewer', actions: allowedOf('viewer') }),
    }),
    false,
    'list_dashboards',
  );

  const secrets = (await session.call('get_settings', {})) as { code?: string };
  expect(secrets).toMatchObject({ code: 'not_allowed' });
  const forbidden = (await session.call('update_settings', { fleetName: 'Never write this' })) as {
    code?: string;
  };
  expect(forbidden).toMatchObject({ code: 'not_allowed' });
  expect(
    (await db.select().from(audit)).filter((row) => row.action === 'assistant.read').slice(before),
  ).toHaveLength(3);
});
