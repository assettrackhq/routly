// Read-only group previews through buildApp and the contract drift check.
import { commandTemplateGroupPreview } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';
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

it('previews every compatibility and displacement without creating a run, command or run audit', async () => {
  const template = await saved('position.request');
  const stale = Array.from({ length: limits.commands.waiting }, (_, index) => ({
    id: `preview-${index}`,
    vehicleId: 'second',
    name: 'reboot' as const,
    state: 'queued' as const,
    createdAt: new Date(index * 1000),
  }));
  await db.insert(unitCommand).values(stale);
  const before = await counts();
  const response = await call('POST', previewPath(template.id), owner, { groupId: 'fleet' });
  expect(response.status).toBe(200);
  const answer = commandTemplateGroupPreview.parse(await response.json());
  expect(answer.units.map((one) => one.compatible)).toEqual([true, true, false]);
  expect(answer.units[1]?.queue.waiting).toHaveLength(limits.commands.waiting);
  expect(answer.units[1]?.removalIds).toEqual([stale[0]?.id]);
  expect(answer.units[2]?.queue.commands).toEqual([]);
  expect(await counts()).toEqual(before);
  expect((await call('POST', previewPath(template.id), viewer, { groupId: 'fleet' })).status).toBe(
    403,
  );
  const beforeDeniedRun = await counts();
  expect(
    (
      await call('POST', `/v1/commands/templates/${template.id}/run`, viewer, {
        kind: 'group',
        groupId: 'fleet',
        revision: template.revision,
      })
    ).status,
  ).toBe(403);
  expect(await counts()).toEqual(beforeDeniedRun);
});
