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

const queuedRows = (unitId: string, prefix: string, count: number, start = 0) =>
  Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${start + index}`,
    vehicleId: unitId,
    name: 'reboot' as const,
    state: 'queued' as const,
    askedByName: 'Grace',
    createdAt: new Date(Date.now() - (count + start - index) * 1000),
  }));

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

  const stale = await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 2,
  });
  expect(stale.status).toBe(409);
  expect(await stale.json()).toEqual({
    error: 'this template was changed; read its new revision',
    code: 'template_revision_conflict',
  });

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
  expect(replacing.removed).toEqual([]);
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
  expect(full.removed).toMatchObject([
    {
      id: 'oldest-waiting',
      name: 'reboot',
      askedBy: 'Grace',
      state: 'queued',
    },
  ]);
  expect(checked.queued.find((one) => one.unitId === 't-now')).toMatchObject({
    removed: [],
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

const CHANGED_QUEUE =
  'The command could not be queued: The queue changed before the command was sent. Read the updated warning and confirm again.';

it('refuses a group unit whose queue filled since the check while the other unit goes out', async () => {
  const made = await save('reboot');
  await db.insert(unitCommand).values(queuedRows('t-off', 'filled-before', 9));
  const checked = commandTemplateCheck.parse(
    await (
      await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
        kind: 'group',
        groupId: 'mixed',
        revision: 1,
      })
    ).json(),
  );
  const off = checked.queued.find((one) => one.unitId === 't-off')!;
  expect(off.removed).toEqual([]);
  await db.insert(unitCommand).values(queuedRows('t-off', 'filled-after', 1, 9));
  const res = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
    expectedRemovals: Object.fromEntries(
      [...checked.receivesNow, ...checked.queued, ...checked.refused].map((one) => [
        one.unitId,
        one.removed.map((command) => command.id),
      ]),
    ),
  });
  expect(res.status).toBe(201);
  const run = commandTemplateRun.parse(await res.json());
  expect(run.targets.find((one) => one.unitId === 't-off')).toMatchObject({
    compatible: false,
    commandId: null,
    state: null,
    refusal: CHANGED_QUEUE,
  });
  expect(run.targets.find((one) => one.unitId === 't-now')).toMatchObject({
    compatible: true,
    state: 'queued',
  });
  const rows = await db
    .select({ state: unitCommand.state })
    .from(unitCommand)
    .where(eq(unitCommand.vehicleId, 't-off'));
  expect(rows.filter((one) => one.state === 'queued')).toHaveLength(10);
  expect(rows.some((one) => one.state === 'cancelled')).toBe(false);
});

it('refuses a group unit when the named removal went out and the next one would be removed', async () => {
  const made = await save('reboot');
  await db.insert(unitCommand).values(queuedRows('t-off', 'went-out', 10));
  const checked = commandTemplateCheck.parse(
    await (
      await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
        kind: 'group',
        groupId: 'mixed',
        revision: 1,
      })
    ).json(),
  );
  const off = checked.queued.find((one) => one.unitId === 't-off')!;
  expect(off.removed.map((one) => one.id)).toEqual(['went-out-0']);
  await db
    .update(unitCommand)
    .set({ state: 'sent', sentAt: new Date() })
    .where(eq(unitCommand.id, 'went-out-0'));
  await db.insert(unitCommand).values(queuedRows('t-off', 'went-out', 1, 10));
  const res = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
    expectedRemovals: {
      't-off': ['went-out-0'],
      't-now': [],
      't-other': [],
      'j-one': [],
    },
  });
  expect(res.status).toBe(201);
  const run = commandTemplateRun.parse(await res.json());
  expect(run.targets.find((one) => one.unitId === 't-off')?.refusal).toBe(CHANGED_QUEUE);
  const rows = await db
    .select({ id: unitCommand.id, state: unitCommand.state })
    .from(unitCommand)
    .where(eq(unitCommand.vehicleId, 't-off'));
  expect(rows.filter((one) => one.state === 'queued')).toHaveLength(10);
  expect(rows.find((one) => one.id === 'went-out-1')?.state).toBe('queued');
  expect(rows.find((one) => one.id === 'went-out-0')?.state).toBe('sent');
});

it('answers 400 to a group send that leaves out every receiver or a unit of no such group', async () => {
  const made = await save('reboot');
  const run = async (excludedUnitIds: string[]) =>
    call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
      kind: 'group',
      groupId: 'mixed',
      revision: 1,
      excludedUnitIds,
    });
  expect((await run(['no-such-unit'])).status).toBe(400);
  const all = await run(['t-now', 't-off']);
  expect(all.status).toBe(400);
  expect(await all.json()).toEqual({
    error: 'every unit that can take the command is left out',
  });
  const one = await run(['t-now']);
  expect(one.status).toBe(201);
  const { targets } = commandTemplateRun.parse(await one.json());
  expect(targets.map((target) => target.unitId).sort()).toEqual(['j-one', 't-off', 't-other']);
});

it('refuses a group unit when a switch of the same output appeared since the check', async () => {
  const made = await save('output.set', { index: 1, on: true });
  await db.insert(unitCommand).values(queuedRows('t-off', 'switch-before', 9));
  const checked = commandTemplateCheck.parse(
    await (
      await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
        kind: 'group',
        groupId: 'mixed',
        revision: 1,
      })
    ).json(),
  );
  const off = checked.queued.find((one) => one.unitId === 't-off')!;
  expect(off.removed).toEqual([]);
  expect(off.replaced).toEqual([]);
  await db.insert(unitCommand).values({
    id: 'switch-after',
    vehicleId: 't-off',
    name: 'output.set',
    properties: { index: 1, on: false },
    state: 'queued',
    askedByName: 'Grace',
    createdAt: new Date(),
  });
  const res = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
    expectedRemovals: {
      't-off': [],
      't-now': [],
      't-other': [],
      'j-one': [],
    },
  });
  expect(res.status).toBe(201);
  const run = commandTemplateRun.parse(await res.json());
  expect(run.targets.find((one) => one.unitId === 't-off')?.refusal).toBe(CHANGED_QUEUE);
  const [still] = await db
    .select({ state: unitCommand.state, error: unitCommand.error })
    .from(unitCommand)
    .where(eq(unitCommand.id, 'switch-after'));
  expect(still).toEqual({ state: 'queued', error: null });
});

it('accepts an already sent switch left out of a group expectedRemovals list', async () => {
  const made = await save('output.set', { index: 1, on: true });
  await db.insert(unitCommand).values({
    id: 'sent-switch',
    vehicleId: 't-off',
    name: 'output.set',
    properties: { index: 1, on: false },
    state: 'sent',
    askedByName: 'Grace',
    createdAt: new Date(Date.now() - 5000),
  });
  const checked = commandTemplateCheck.parse(
    await (
      await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
        kind: 'group',
        groupId: 'mixed',
        revision: 1,
      })
    ).json(),
  );
  const off = checked.queued.find((one) => one.unitId === 't-off')!;
  expect(off.replaced).toMatchObject([{ id: 'sent-switch', state: 'sent' }]);
  const res = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
    expectedRemovals: {
      't-off': off.replaced.filter((one) => one.state === 'queued').map((one) => one.id),
      't-now': [],
      't-other': [],
      'j-one': [],
    },
  });
  expect(res.status).toBe(201);
  const run = commandTemplateRun.parse(await res.json());
  expect(run.targets.find((one) => one.unitId === 't-off')).toMatchObject({
    compatible: true,
    state: 'queued',
    refusal: null,
  });
  const [replaced] = await db
    .select({ state: unitCommand.state, error: unitCommand.error })
    .from(unitCommand)
    .where(eq(unitCommand.id, 'sent-switch'));
  expect(replaced).toEqual({
    state: 'cancelled',
    error: 'replaced by a newer switch of this output',
  });
});

it('treats a unit missing from expectedRemovals as confirming no removals and ignores unknown ids', async () => {
  const made = await save('reboot');
  await db.insert(unitCommand).values(queuedRows('t-off', 'missing-entry', 10));
  const res = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
    expectedRemovals: { 'no-such-unit': ['unknown-command'] },
  });
  expect(res.status).toBe(201);
  const run = commandTemplateRun.parse(await res.json());
  expect(run.targets.find((one) => one.unitId === 't-off')?.refusal).toBe(CHANGED_QUEUE);
  expect(run.targets.find((one) => one.unitId === 't-now')).toMatchObject({
    compatible: true,
    state: 'queued',
  });
  const rows = await db
    .select({ state: unitCommand.state })
    .from(unitCommand)
    .where(eq(unitCommand.vehicleId, 't-off'));
  expect(rows.filter((one) => one.state === 'queued')).toHaveLength(10);
});

it('returns the same run for a repeated id when group expectedRemovals is sent', async () => {
  const made = await save('reboot');
  const body = {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
    id: 'repeat-with-expected-removals',
    expectedRemovals: { 't-off': [], 't-now': [] },
  };
  const first = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, body);
  expect(first.status).toBe(201);
  const firstRun = commandTemplateRun.parse(await first.json());
  const before = await counts();
  const again = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, body);
  expect(again.status).toBe(201);
  expect(commandTemplateRun.parse(await again.json()).id).toBe(firstRun.id);
  expect(await counts()).toEqual(before);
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

it('accepts 260 units when the install raises the limit and keeps the plain sentence past it', async () => {
  const original = limits.commandTemplateGroup;
  (limits as { commandTemplateGroup: number }).commandTemplateGroup = 300;
  try {
    const ids = Array.from({ length: 260 }, (_, index) => `raised-unit-${index}`);
    const units = (list: string[]) =>
      list.map((id) => ({
        id,
        ident: id,
        name: id,
        protocol: 'teltonika' as const,
        model: 'FMB tracker',
        connected: false,
      }));
    await db.insert(vehicle).values(units(ids));
    await db.insert(unitGroup).values({ id: 'raised-group', name: 'Raised limit group' });
    await db
      .insert(unitGroupMember)
      .values(ids.map((unitId) => ({ groupId: 'raised-group', unitId })));
    const made = await save('reboot');
    const checked = await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
      kind: 'group',
      groupId: 'raised-group',
      revision: 1,
    });
    expect(checked.status).toBe(200);
    const answer = commandTemplateCheck.parse(await checked.json());
    const checkedIds = [...answer.receivesNow, ...answer.queued, ...answer.refused].map(
      (one) => one.unitId,
    );
    expect(checkedIds).toHaveLength(260);
    const expectedRemovals = Object.fromEntries(checkedIds.map((id) => [id, []]));
    const ran = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
      kind: 'group',
      groupId: 'raised-group',
      revision: 1,
      checkedUnitIds: checkedIds,
      expectedRemovals,
    });
    const ranBody = await ran.json();
    expect(ran.status, JSON.stringify(ranBody)).toBe(201);
    const run = commandTemplateRun.parse(ranBody);
    expect(run.targets).toHaveLength(260);
    expect(run.targets.every((one) => one.compatible)).toBe(true);

    const extra = Array.from({ length: 41 }, (_, index) => `raised-unit-${260 + index}`);
    await db.insert(vehicle).values(units(extra));
    await db
      .insert(unitGroupMember)
      .values(extra.map((unitId) => ({ groupId: 'raised-group', unitId })));
    const tooMany = [...ids, ...extra];
    const tooManyRemovals = Object.fromEntries(tooMany.map((id) => [id, []]));
    const plain = 'A command template submits at most 300 units at once. Choose a smaller group.';
    const tooBigCheck = await call(
      'POST',
      `/v1/commands/templates/${made.id}/check`,
      cookies.owner,
      { kind: 'group', groupId: 'raised-group', revision: 1 },
    );
    expect(tooBigCheck.status).toBe(413);
    expect((await tooBigCheck.json()).error).toBe(plain);
    const tooBigRun = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
      kind: 'group',
      groupId: 'raised-group',
      revision: 1,
      checkedUnitIds: tooMany,
      expectedRemovals: tooManyRemovals,
    });
    expect(tooBigRun.status).toBe(413);
    expect((await tooBigRun.json()).error).toBe(plain);
  } finally {
    (limits as { commandTemplateGroup: number }).commandTemplateGroup = original;
  }
});

it('names every older waiting command a full queue would remove', async () => {
  const made = await save('reboot');
  const count = limits.commands.waiting;
  const rows = Array.from({ length: count + 2 }, (_, index) => ({
    id: `too-many-${index}`,
    vehicleId: 't-off',
    name: 'reboot' as const,
    state: 'queued' as const,
    askedByName: 'Grace',
    createdAt: new Date(Date.now() - (count + 2 - index) * 1000),
  }));
  await db.insert(unitCommand).values(rows);
  const res = await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
  });
  expect(res.status).toBe(200);
  const checked = commandTemplateCheck.parse(await res.json());
  const full = checked.queued.find((one) => one.unitId === 't-off')!;
  expect(full.removed.map((one) => one.id)).toEqual(['too-many-0', 'too-many-1', 'too-many-2']);
});

it('refuses a group run when the members changed since its check and sends nothing', async () => {
  await db.insert(unitGroup).values({ id: 'member-change', name: 'Changing group' });
  await db.insert(unitGroupMember).values([
    { groupId: 'member-change', unitId: 't-now' },
    { groupId: 'member-change', unitId: 't-off' },
  ]);
  const made = await save('reboot');
  const checked = ['t-now', 't-off'];
  const accepted = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'member-change',
    revision: 1,
    checkedUnitIds: checked,
  });
  expect(accepted.status).toBe(201);

  await db.insert(unitGroupMember).values({ groupId: 'member-change', unitId: 't-other' });
  const before = await counts();
  const refused = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'member-change',
    revision: 1,
    checkedUnitIds: checked,
  });
  expect(refused.status).toBe(409);
  const refusedBody = await refused.json();
  expect(refusedBody.error).toMatch(/group changed since the check/);
  expect(refusedBody.code).toBeUndefined();
  expect(await counts()).toEqual(before);

  await db.delete(unitGroupMember).where(eq(unitGroupMember.groupId, 'member-change'));
  await db.delete(unitGroup).where(eq(unitGroup.id, 'member-change'));
});

it('returns one existing run for a repeated id and refuses that id for another command', async () => {
  const made = await save('reboot');
  const other = await save('position.request');
  const checked = ['j-one', 't-now', 't-off', 't-other'];
  const body = {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
    id: 'one-question-id',
    checkedUnitIds: checked,
  };
  const first = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, body);
  expect(first.status).toBe(201);
  const firstRun = commandTemplateRun.parse(await first.json());
  expect(firstRun.id).toBe('one-question-id');
  const afterFirst = await counts();

  const again = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, body);
  expect(again.status).toBe(201);
  expect(commandTemplateRun.parse(await again.json()).id).toBe(firstRun.id);
  expect(await counts()).toEqual(afterFirst);

  const byOtherPerson = await call(
    'POST',
    `/v1/commands/templates/${made.id}/run`,
    cookies.operator,
    body,
  );
  expect(byOtherPerson.status).toBe(409);
  expect((await byOtherPerson.json()).code).toBeUndefined();
  const byOtherTemplate = await call(
    'POST',
    `/v1/commands/templates/${other.id}/run`,
    cookies.owner,
    body,
  );
  expect(byOtherTemplate.status).toBe(409);
  expect(await counts()).toEqual(afterFirst);

  await db.insert(unitGroup).values({ id: 'another-group', name: 'Another run group' });
  await db.insert(unitGroupMember).values({ groupId: 'another-group', unitId: 't-now' });
  const byOtherGroup = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    ...body,
    groupId: 'another-group',
  });
  expect(byOtherGroup.status).toBe(409);
  expect(await counts()).toEqual(afterFirst);
  await db.delete(unitGroupMember).where(eq(unitGroupMember.groupId, 'another-group'));
  await db.delete(unitGroup).where(eq(unitGroup.id, 'another-group'));
});

it('sends once when two requests carry the same new id at the same moment', async () => {
  const made = await save('reboot');
  const body = {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
    id: 'simultaneous-question-id',
    checkedUnitIds: ['j-one', 't-now', 't-off', 't-other'],
  };
  const [left, right] = await Promise.all([
    call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, body),
    call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, body),
  ]);
  expect([left.status, right.status]).toEqual([201, 201]);
  const leftRun = commandTemplateRun.parse(await left.json());
  const rightRun = commandTemplateRun.parse(await right.json());
  expect(leftRun.id).toBe('simultaneous-question-id');
  expect(rightRun.id).toBe(leftRun.id);
  expect(rightRun).toEqual(leftRun);
  expect(
    leftRun.targets
      .filter((one) => one.compatible)
      .every((one) => one.commandId !== null && one.state !== null),
  ).toBe(true);
  const stored = await db
    .select()
    .from(runTable)
    .where(eq(runTable.id, 'simultaneous-question-id'));
  expect(stored).toHaveLength(1);
  const commands = await db.select().from(unitCommand);
  expect(commands).toHaveLength(leftRun.targets.filter((one) => one.compatible).length);
  const auditedRun = await db
    .select()
    .from(audit)
    .where(eq(audit.target, 'simultaneous-question-id'));
  expect(auditedRun).toHaveLength(1);
});

it('answers a repeated id whose command was deleted since, and sends nothing', async () => {
  const made = await save('reboot');
  const body = {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
    id: 'deleted-command-id',
  };
  const first = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, body);
  expect(first.status).toBe(201);
  const firstRun = commandTemplateRun.parse(await first.json());
  const target = firstRun.targets.find((one) => one.compatible)!;
  await db.delete(unitCommand).where(eq(unitCommand.id, target.commandId!));
  const before = (await db.select().from(unitCommand)).length;
  const again = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, body);
  expect(again.status).toBe(201);
  const replay = commandTemplateRun.parse(await again.json());
  expect(replay.id).toBe('deleted-command-id');
  expect(replay.targets.find((one) => one.unitId === target.unitId)).toMatchObject({
    compatible: true,
    commandId: null,
    state: null,
    refusal: null,
  });
  expect((await db.select().from(unitCommand)).length).toBe(before);
});

it('refuses a run id longer than 64 characters', async () => {
  const made = await save('reboot');
  const tooLong = 'x'.repeat(65);
  const run = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
    id: tooLong,
  });
  expect(run.status).toBe(400);
  expect((await run.json()).error).toContain('64');
  const check = await call('POST', `/v1/commands/templates/${made.id}/check`, cookies.owner, {
    kind: 'group',
    groupId: 'mixed',
    revision: 1,
    id: tooLong,
  });
  expect(check.status).toBe(400);
});

it('checks exact names across protocols, roles and revisions and rejects changed bindings before sending', async () => {
  const name = 'Synthetic status';
  const create = async (q: ReturnType<typeof question>) => {
    const response = await call('POST', '/v1/commands/templates', cookies.owner, {
      name,
      question: q,
    });
    expect(response.status).toBe(201);
    return response.json();
  };
  const raw = await create(question('custom', { text: 'test' }, 'teltonika', ['Other model']));
  const jt = await create(question('position.request', undefined, 'jt808', ['JT board']));
  const menu = async (cookie: string) => {
    const response = await call('GET', '/v1/unit-groups/mixed/command-templates?byName=1', cookie);
    const entries = groupCommandTemplates
      .parse(await response.json())
      .templates.filter((t) => t.name === name);
    expect(entries).toHaveLength(1);
    return entries[0]!;
  };
  const entry = await menu(cookies.owner);
  expect(entry).toMatchObject({ mixed: true, canTake: 2 });
  const operator = await menu(cookies.operator);
  expect(operator).toMatchObject({ id: jt.id, canTake: 1 });
  const path = `/v1/commands/templates/${entry.id}`;
  const body = {
    kind: 'group',
    groupId: 'mixed',
    revision: entry.revision,
    selection: entry.selection,
  };
  const preview = commandTemplateCheck.parse(
    await (await call('POST', `${path}/check`, cookies.owner, body)).json(),
  );
  const receiving = [...preview.receivesNow, ...preview.queued].map((t) => t.unitId);
  expect(receiving.sort()).toEqual(['j-one', 't-other']);
  const send = {
    ...body,
    id: 'named-http',
    checkedUnitIds: [...receiving, 't-now', 't-off'],
    checkedReceiverIds: receiving,
    expectedRemovals: {},
  };
  const before = await counts();
  expect((await call('POST', `${path}/run`, cookies.owner, body)).status).toBe(409);
  expect([403, 409]).toContain((await call('POST', `${path}/run`, cookies.operator, send)).status);
  const other = entry.id === raw.id ? jt : raw;
  await db.update(commandTemplate).set({ revision: 2 }).where(eq(commandTemplate.id, other.id));
  expect((await call('POST', `${path}/run`, cookies.owner, send)).status).toBe(409);
  expect((await call('POST', `${path}/check`, cookies.owner, body)).status).toBe(409);
  expect(await counts()).toEqual(before);
  const refreshed = await menu(cookies.owner);
  const confirmed = { ...send, selection: refreshed.selection, revision: refreshed.revision };
  const reply = await call('POST', `${path}/run`, cookies.owner, confirmed);
  expect(reply.status).toBe(201);
  const submitted = commandTemplateRun.parse(await reply.json());
  expect(
    submitted.targets
      .filter((t) => t.compatible)
      .map((t) => t.matched?.id)
      .sort(),
  ).toEqual([raw.id, jt.id].sort());
  expect(await (await call('POST', `${path}/run`, cookies.owner, confirmed)).json()).toEqual(
    submitted,
  );
  expect(await db.select().from(unitCommand)).toHaveLength(2);
});
