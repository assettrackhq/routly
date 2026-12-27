// Read-only group previews through buildApp and the contract drift check.
import { commandTemplateGroupPreview } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';
import type { User } from '../db/schema.js';

const { db } = await import('../db/client.js');
const {
  audit,
  commandTemplateRun: runTable,
  unitCommand,
  unitGroup,
  unitGroupMember,
  user,
  vehicle,
} = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { buildApp } = await import('../app.js');
const { deps } = await import('../ports/index.js');
const { limits } = await import('../config/limits.js');
const { env } = await import('../config/env.js');
const savedGateway = env.gatewayUrl;

const password = 'group command test password';
const hash = await hashPassword(password);
const person = (id: string, role: User['role']): User => ({
  id,
  email: `${id}@example.com`,
  name: id,
  role,
  firstName: '',
  lastName: '',
  passwordHash: hash,
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
});
await db.insert(user).values([person('owner', 'owner'), person('viewer', 'viewer')]);
await db.insert(vehicle).values([
  { id: 'first', ident: 'group-first', name: 'A first', protocol: 'jt808', model: 'JT board' },
  { id: 'second', ident: 'group-second', name: 'B second', protocol: 'jt808', model: 'JT board' },
  { id: 'other', ident: 'group-other', name: 'C other', protocol: 'jt808', model: 'Other board' },
]);
await db.insert(unitGroup).values({ id: 'fleet', name: 'Guarded fleet' });
await db.insert(unitGroupMember).values([
  { groupId: 'fleet', unitId: 'first' },
  { groupId: 'fleet', unitId: 'second' },
  { groupId: 'fleet', unitId: 'other' },
]);
const app = buildApp(deps());
async function cookie(id: string) {
  const response = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@example.com`, password }),
  });
  return response.headers.get('set-cookie') ?? '';
}
const owner = await cookie('owner');
const viewer = await cookie('viewer');
async function call(method: string, path: string, by: string, body?: object) {
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json', cookie: by },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
async function saved(command = 'reboot') {
  const response = await call('POST', '/v1/commands/templates', owner, {
    name: `Group ${command}`,
    question: {
      command,
      protocol: 'jt808',
      profiles: ['JT board'],
      ...(command === 'position.request' ? {} : { properties: {} }),
    },
  });
  const answer = await response.json();
  expect(response.status, JSON.stringify(answer)).toBe(201);
  return answer as { id: string; revision: number };
}
const previewPath = (id: string) => `/v1/commands/templates/${id}/group-preview`;
const counts = async () => ({
  runs: await db.select().from(runTable),
  commands: await db.select().from(unitCommand),
  audits: await db.select().from(audit).where(eq(audit.action, 'commands.template.run')),
});
beforeEach(async () => {
  await db.delete(unitCommand);
  await db.delete(runTable);
  await db.delete(audit).where(eq(audit.action, 'commands.template.run'));
});

it('batches queue and history reads for a large group', async () => {
  const template = await saved('position.request');
  const units = Array.from({ length: 100 }, (_, index) => ({
    id: `batch-${index}`,
    ident: `batch-${index}`,
    name: `Unit ${index}`,
    protocol: 'jt808' as const,
    model: 'JT board',
  }));
  await db.insert(vehicle).values(units);
  await db
    .insert(unitGroupMember)
    .values(units.map(({ id }) => ({ groupId: 'fleet', unitId: id })));
  const queries: string[] = [];
  const session = (
    deps().database.db as unknown as {
      _: { session: { execute: (this: unknown, ...args: never[]) => unknown } };
    }
  )._.session;
  const original = session.execute;
  vi.spyOn(session, 'execute').mockImplementation(function (this: unknown, ...args: unknown[]) {
    queries.push(String(args[0]));
    return original.apply(this, args as never[]);
  });
  const response = await call('POST', previewPath(template.id), owner, { groupId: 'fleet' });
  expect(response.status).toBe(200);
  expect(commandTemplateGroupPreview.parse(await response.json()).units).toHaveLength(103);
  expect(queries.length, queries.join('\n')).toBeLessThanOrEqual(10);
});

it('previews every compatibility and displacement without creating a run, command or run audit', async () => {
  const template = await saved('position.request');
  const stale = Array.from({ length: limits.commands.waiting + 2 }, (_, index) => ({
    id: `preview-${index}`,
    vehicleId: 'second',
    name: 'reboot' as const,
    state: 'queued' as const,
    createdAt: new Date(index * 1000),
  }));
  await db.insert(unitCommand).values(
    stale.concat([
      {
        id: 'excluded',
        vehicleId: 'other',
        name: 'reboot',
        state: 'queued',
        createdAt: new Date(),
      },
    ]),
  );
  const before = await counts();
  const response = await call('POST', previewPath(template.id), owner, { groupId: 'fleet' });
  expect(response.status).toBe(200);
  const answer = commandTemplateGroupPreview.parse(await response.json());
  expect(answer.units.slice(0, 3).map((one) => one.compatible)).toEqual([true, true, false]);
  expect(answer.units[1]?.queue.waiting).toHaveLength(limits.commands.waiting + 2);
  expect(answer.units[1]?.removalIds).toEqual(stale.slice(0, 3).map((one) => one.id));
  expect(answer.units[2]?.queue.commands.map((one) => one.id)).toEqual(['excluded']);
  expect(answer.units[2]?.queue.total).toBe(1);
  expect(answer.units[2]?.removalIds).toEqual([]);
  expect(await counts()).toEqual(before);
  expect(
    (await call('POST', previewPath(template.id), owner, { groupId: 'fleet', extra: 1 })).status,
  ).toBe(400);
  Object.assign(env, { gatewayUrl: 'http://unused.gateway' });
  await db.update(vehicle).set({ connected: true }).where(eq(vehicle.id, 'first'));
  await db.update(unitCommand).set({ state: 'answered' }).where(eq(unitCommand.id, 'preview-0'));
  await db.insert(unitCommand).values({
    id: 'old-first',
    vehicleId: 'first',
    name: 'position.request',
    state: 'answered',
  });
  const previewNow = async (id = template.id) =>
    commandTemplateGroupPreview.parse(
      await (await call('POST', previewPath(id), owner, { groupId: 'fleet' })).json(),
    );
  const sent = await previewNow();
  expect(sent.units[0]?.removalIds).toEqual([]);
  expect(sent.units[0]?.delivery).toBe('now');
  expect(sent.units[1]?.removalIds).toEqual(['preview-1', 'preview-2']);
  await db.delete(unitCommand).where(eq(unitCommand.vehicleId, 'second'));
  await db
    .update(unitCommand)
    .set({ name: 'reboot', state: 'queued' })
    .where(eq(unitCommand.id, 'old-first'));
  expect((await previewNow()).units[0]?.delivery).toBe('queued');
  expect((await counts()).runs).toHaveLength(0);
  expect((await counts()).audits).toHaveLength(0);
  expect((await call('POST', previewPath(template.id), viewer, { groupId: 'fleet' })).status).toBe(
    403,
  );
  const _beforeDeniedRun = await counts();
  expect(
    (
      await call('POST', `/v1/commands/templates/${template.id}/run`, viewer, {
        kind: 'group',
        groupId: 'fleet',
        revision: template.revision,
      })
    ).status,
  ).toBe(403);
  Object.assign(env, { gatewayUrl: savedGateway });
});
