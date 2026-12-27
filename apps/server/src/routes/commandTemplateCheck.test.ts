process.env.FS_CONTRACT_CHECK = 'on';
process.env.FS_GATEWAY_URL = 'http://gateway.test';
delete process.env.FS_GATEWAY_TOKEN;

global.fetch = () => Promise.reject(new TypeError('no gateway in these tests'));

import type { CommandName, SupportedProtocol } from '@routly/contract';
import { commandTemplateCheck, commandTemplateRun, groupCommandTemplates } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';
import type { User } from '../db/schema.js';

const { db } = await import('../db/client.js');
const {
  audit,
  commandTemplate,
  commandTemplateRun: runTable,
  commandTemplateTarget,
  organization,
  unitCommand,
  unitGroup,
  unitGroupMember,
  user,
  vehicle,
} = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { acrossOrgs, withOrg } = await import('../db/org.js');
const { deps } = await import('../ports/index.js');
const { limits } = await import('../config/limits.js');
const { env } = await import('../config/env.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
const HASH = await hashPassword(PASSWORD);
const person = (id: string, role: User['role']): User => ({
  id,
  email: `${id}@example.com`,
  name: id,
  role,
  firstName: '',
  lastName: '',
  passwordHash: HASH,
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
await db
  .insert(user)
  .values([person('owner', 'owner'), person('operator', 'operator'), person('viewer', 'viewer')]);
await db.insert(vehicle).values([
  {
    id: 't-now',
    ident: 'check-t-now',
    name: 'Alpha Online',
    protocol: 'teltonika',
    model: 'FMB tracker',
    connected: true,
  },
  {
    id: 't-off',
    ident: 'check-t-off',
    name: 'Beta Offline',
    protocol: 'teltonika',
    model: 'FMB tracker',
    connected: false,
  },
  {
    id: 't-other',
    ident: 'check-t-other',
    name: 'Gamma Other',
    protocol: 'teltonika',
    model: 'Other model',
    connected: true,
  },
  {
    id: 'j-one',
    ident: 'check-j-one',
    name: 'Delta JT',
    protocol: 'jt808',
    model: 'JT board',
    connected: true,
  },
]);
await db.insert(unitGroup).values([
  { id: 'mixed', name: 'Mixed check group' },
  { id: 'empty', name: 'Empty check group' },
]);
await db.insert(unitGroupMember).values([
  { groupId: 'mixed', unitId: 't-now' },
  { groupId: 'mixed', unitId: 't-off' },
  { groupId: 'mixed', unitId: 't-other' },
  { groupId: 'mixed', unitId: 'j-one' },
]);
const app = buildApp(deps());

async function signIn(id: string) {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@example.com`, password: PASSWORD }),
  });
  return res.headers.get('set-cookie') ?? '';
}
const cookies = {
  owner: await signIn('owner'),
  operator: await signIn('operator'),
  viewer: await signIn('viewer'),
};
/* biome-ignore lint/suspicious/noExplicitAny: route test responses carry deliberately varied JSON shapes. */
const call = <T = any>(method: string, path: string, cookie: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }) as Promise<Omit<Response, 'json'> & { json(): Promise<T> }>;
const question = (
  command: CommandName,
  properties?: Record<string, unknown>,
  protocol: SupportedProtocol = 'teltonika',
  profiles = ['FMB tracker'],
) => ({
  command,
  protocol,
  profiles,
  ...(properties === undefined ? {} : { properties }),
});
async function save(
  command: CommandName,
  properties?: Record<string, unknown>,
  protocol: SupportedProtocol = 'teltonika',
  profiles = ['FMB tracker'],
) {
  const res = await call('POST', '/v1/commands/templates', cookies.owner, {
    name: `Check ${command}`,
    question: question(command, properties, protocol, profiles),
  });
  const json = await res.json();
  expect(res.status, JSON.stringify(json)).toBe(201);
  return json as { id: string; revision: number };
}
const counts = async () => ({
  runs: (await db.select().from(runTable)).length,
  targets: (await db.select().from(commandTemplateTarget)).length,
  commands: (await db.select().from(unitCommand)).length,
  audit: (await db.select().from(audit)).length,
});

beforeEach(async () => {
  await db.delete(unitCommand);
  await db.delete(audit);
});

const fullRefusal = (unitName: string, reason: string) =>
  `${unitName} ${reason.startsWith('Model ') ? 'is ' : ''}${reason[0]!.toLowerCase()}${reason.slice(1)}. No command was sent.`;

it('checks the same units the run decides on, without writing anything', async () => {
  const made = await save('reboot');
  const before = await counts();
  const res = await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
  });
  expect(res.status).toBe(200);
  const checked = commandTemplateCheck.parse(await res.json());
  expect(checked.groupId).toBe('mixed');
  expect(checked.receivesNow.map((one) => one.unitId)).toEqual(['t-now']);
  expect(checked.queued.map((one) => one.unitId)).toEqual(['t-off']);
  expect(checked.refused.map((one) => one.unitId).sort()).toEqual(['j-one', 't-other']);
  const listed = [...checked.receivesNow, ...checked.queued, ...checked.refused].map(
    (one) => one.unitId,
  );
  expect(listed.sort()).toEqual(['j-one', 't-now', 't-off', 't-other']);
  expect(new Set(listed).size).toBe(listed.length);
  expect(
    checked.refused
      .map((one) => [one.unitId, one.refusal] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  ).toEqual([
    ['j-one', 'Speaks jt808, not teltonika'],
    ['t-other', 'Model Other model, not FMB tracker'],
  ]);
  expect(await counts()).toEqual(before);

  const single = await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
    kind: 'unit',
    unitId: 't-now',
    revision: 1,
  });
  expect(single.status).toBe(200);
  const one = commandTemplateCheck.parse(await single.json());
  expect(one.groupId).toBeNull();
  expect(one.receivesNow.map((row) => row.unitId)).toEqual(['t-now']);
  expect(await counts()).toEqual(before);

  const runRes = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
  });
  expect(runRes.status).toBe(201);
  const run = commandTemplateRun.parse(await runRes.json());
  const refusedReasons = new Map(checked.refused.map((one) => [one.unitId, one.refusal ?? '']));
  const runRefused = run.targets.filter((one) => !one.compatible);
  expect(runRefused.map((one) => one.unitId).sort()).toEqual([...refusedReasons.keys()].sort());
  for (const one of runRefused) {
    const reason = refusedReasons.get(one.unitId)!;
    expect(fullRefusal(one.unitName, reason)).toBe(one.refusal);
  }
  expect(
    run.targets
      .filter((one) => one.compatible)
      .map((one) => one.unitId)
      .sort(),
  ).toEqual([...checked.receivesNow, ...checked.queued].map((one) => one.unitId).sort());
});

it('queues a connected unit with an empty queue when no gateway is configured', async () => {
  const made = await save('reboot');
  const url = env.gatewayUrl;
  (env as { gatewayUrl: string }).gatewayUrl = '';
  try {
    const res = await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
      kind: 'unit',
      unitId: 't-now',
      revision: 1,
    });
    expect(res.status).toBe(200);
    const checked = commandTemplateCheck.parse(await res.json());
    expect(checked.receivesNow).toEqual([]);
    expect(checked.queued.map((one) => one.unitId)).toEqual(['t-now']);
  } finally {
    (env as { gatewayUrl: string }).gatewayUrl = url;
  }
});

it('names the open command of the same output a send replaces and changes no queue row', async () => {
  const made = await save('output.set', { index: 1, on: true });
  await db.insert(unitCommand).values({
    id: 'older-switch',
    vehicleId: 't-now',
    name: 'output.set',
    properties: { index: 1, on: false },
    state: 'sent',
    askedByName: 'Grace',
    createdAt: new Date(Date.now() - 5000),
  });
  const before = await counts();
  const res = await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
  });
  expect(res.status).toBe(200);
  const checked = commandTemplateCheck.parse(await res.json());
  const replacing = checked.receivesNow.find((one) => one.unitId === 't-now')!;
  expect(replacing.replaced).toMatchObject([
    {
      id: 'older-switch',
      name: 'output.set',
      properties: { index: 1, on: false },
      askedBy: 'Grace',
      state: 'sent',
    },
  ]);
  expect(replacing.removed).toBeNull();
  expect(await counts()).toEqual(before);
  const still = await db
    .select({ state: unitCommand.state, error: unitCommand.error })
    .from(unitCommand)
    .where(eq(unitCommand.id, 'older-switch'));
  expect(still[0]).toEqual({ state: 'sent', error: null });

  const runRes = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
  });
  expect(runRes.status).toBe(201);
  const replaced = await db
    .select({ state: unitCommand.state, error: unitCommand.error })
    .from(unitCommand)
    .where(eq(unitCommand.id, 'older-switch'));
  expect(replaced[0]).toEqual({
    state: 'cancelled',
    error: 'replaced by a newer switch of this output',
  });
});

it('names the oldest waiting command a full queue would remove and changes no queue row', async () => {
  const made = await save('reboot');
  const count = limits.commands.waiting;
  const rows = Array.from({ length: count }, (_, index) => ({
    id: index === 0 ? 'oldest-waiting' : `waiting-${index}`,
    vehicleId: 't-off',
    name: 'reboot' as const,
    state: 'queued' as const,
    askedByName: 'Grace',
    createdAt: new Date(Date.now() - (count - index) * 1000),
  }));
  await db.insert(unitCommand).values(rows);
  await db.insert(unitCommand).values(
    Array.from({ length: 3 }, (_, index) => ({
      id: `short-${index}`,
      vehicleId: 't-now',
      name: 'reboot' as const,
      state: 'queued' as const,
      askedByName: 'Grace',
      createdAt: new Date(Date.now() - (3 - index) * 1000),
    })),
  );
  const before = await counts();
  const res = await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
  });
  expect(res.status).toBe(200);
  const checked = commandTemplateCheck.parse(await res.json());
  const full = checked.queued.find((one) => one.unitId === 't-off')!;
  expect(full.removed).toMatchObject({
    id: 'oldest-waiting',
    name: 'reboot',
    askedBy: 'Grace',
    state: 'queued',
  });
  expect(checked.queued.find((one) => one.unitId === 't-now')).toMatchObject({
    removed: null,
    replaced: [],
  });
  expect(await counts()).toEqual(before);
  const still = await db
    .select({ state: unitCommand.state, error: unitCommand.error })
    .from(unitCommand)
    .where(eq(unitCommand.id, 'oldest-waiting'));
  expect(still[0]).toEqual({ state: 'queued', error: null });

  const runRes = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
  });
  expect(runRes.status).toBe(201);
  const dropped = await db
    .select({ state: unitCommand.state, error: unitCommand.error })
    .from(unitCommand)
    .where(eq(unitCommand.id, 'oldest-waiting'));
  expect(dropped[0]).toEqual({ state: 'cancelled', error: 'queue full' });
});

it('refuses the check and leaves unpermitted templates out of the group list', async () => {
  const output = await save('output.set', { index: 1, on: true });
  const reboot = await save('reboot', undefined, 'jt808', ['JT board']);
  const checked = await call(
    'POST',
    `/v1/commands/templates/${output.id}/check`,
    cookies.operator,
    {
      kind: 'group',
      groupId: 'mixed',
      revision: 1,
    },
  );
  expect(checked.status).toBe(403);
  expect((await checked.json()).error).toBe('not allowed: unit.output');
  const refused = await call('POST', `/v1/commands/templates/${reboot.id}/check`, cookies.viewer, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
  });
  expect(refused.status).toBe(403);
  expect((await refused.json()).error).toBe('not allowed: unit.control');

  const operatorList = await call(
    'GET',
    '/v1/unit-groups/mixed/command-templates',
    cookies.operator,
  );
  expect(operatorList.status).toBe(200);
  const forOperator = groupCommandTemplates.parse(await operatorList.json());
  expect(forOperator.units).toBe(4);
  expect(forOperator.templates.some((one) => one.id === output.id)).toBe(false);
  expect(forOperator.templates.find((one) => one.id === reboot.id)).toMatchObject({ canTake: 1 });

  const ownerList = await call('GET', '/v1/unit-groups/mixed/command-templates', cookies.owner);
  expect(ownerList.status).toBe(200);
  const forOwner = groupCommandTemplates.parse(await ownerList.json());
  expect(forOwner.templates.find((one) => one.id === output.id)).toMatchObject({ canTake: 2 });
  expect(
    (await call('GET', '/v1/unit-groups/mixed/command-templates', cookies.viewer)).status,
  ).toBe(403);
});

it('keeps another organisation’s group and template invisible', async () => {
  await acrossOrgs(() =>
    db.insert(organization).values({ id: 'check-other-org', name: 'Check other' }),
  );
  await withOrg('check-other-org', async () => {
    await db.insert(user).values(person('foreign-owner', 'owner'));
    await db.insert(vehicle).values({
      id: 'foreign-unit',
      ident: 'check-foreign-unit',
      name: 'Foreign unit',
      protocol: 'teltonika',
      model: 'FMB tracker',
    });
    await db.insert(unitGroup).values({ id: 'foreign-group', name: 'Foreign group' });
    await db.insert(unitGroupMember).values({ groupId: 'foreign-group', unitId: 'foreign-unit' });
    await db.insert(commandTemplate).values({
      id: 'foreign-template',
      name: 'Foreign reboot',
      profiles: ['FMB tracker'],
      command: 'reboot',
      protocol: 'teltonika',
      properties: {},
      revision: 1,
    });
  });
  const own = await save('reboot');
  expect(
    (
      await call('POST', `/v1/commands/templates/${own.id}/check`, cookies.owner, {
        kind: 'group',
        groupId: 'foreign-group',
        revision: 1,
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await call('POST', '/v1/commands/templates/foreign-template/check', cookies.owner, {
        kind: 'group',
        groupId: 'mixed',
        revision: 1,
      })
    ).status,
  ).toBe(404);
  const foreign = await signIn('foreign-owner');
  expect(
    (
      await call('POST', `/v1/commands/templates/${own.id}/check`, foreign, {
        kind: 'group',
        groupId: 'foreign-group',
        revision: 1,
      })
    ).status,
  ).toBe(404);
  expect((await call('GET', '/v1/unit-groups/mixed/command-templates', foreign)).status).toBe(404);
});

it('answers an empty group with empty lists and every template for no units', async () => {
  await save('reboot');
  const res = await call('POST', '/v1/commands/templates/any-empty/check', cookies.owner, {
    kind: 'group',
    groupId: 'empty',
    revision: 1,
  });
  expect(res.status).toBe(404);
  const made = await save('position.request');
  const checked = await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
    kind: 'group',
    groupId: 'empty',
    revision: 1,
  });
  expect(checked.status).toBe(200);
  const answer = commandTemplateCheck.parse(await checked.json());
  expect(answer).toMatchObject({ receivesNow: [], queued: [], refused: [] });
  const listed = await call('GET', '/v1/unit-groups/empty/command-templates', cookies.owner);
  expect(listed.status).toBe(200);
  const options = groupCommandTemplates.parse(await listed.json());
  expect(options).toEqual({ templates: [], units: 0 });
});

it('refuses a check for a group over the size limit, as the run does', async () => {
  const ids = Array.from(
    { length: limits.commandTemplateGroup + 1 },
    (_, index) => `big-unit-${index}`,
  );
  await db
    .insert(vehicle)
    .values(ids.map((id) => ({ id, ident: id, name: id, protocol: 'teltonika' as const })));
  await db.insert(unitGroup).values({ id: 'too-big', name: 'Too big check group' });
  await db.insert(unitGroupMember).values(ids.map((unitId) => ({ groupId: 'too-big', unitId })));
  const made = await save('reboot');
  const before = await counts();
  const res = await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
    kind: 'group',
    groupId: 'too-big',
    revision: 1,
  });
  expect(res.status).toBe(413);
  expect((await res.json()).error).toContain(String(limits.commandTemplateGroup));
  expect(await counts()).toEqual(before);
  const ran = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'too-big',
    revision: 1,
  });
  expect(ran.status).toBe(413);
});
