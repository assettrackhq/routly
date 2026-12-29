// A group send is stored whole: its units' commands, its refusals and its audit row, or nothing. The
// overlapping cases need several connections: set FS_TEST_DATABASE_URL to a disposable Postgres.
import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const gateway = vi.hoisted(() => ({ on: false, ask: vi.fn(), outcome: vi.fn() }));
vi.mock('../../infra/gateway.js', async (original) => ({
  ...(await original<typeof import('../../infra/gateway.js')>()),
  gatewayConfigured: () => gateway.on,
  askCommand: gateway.ask,
  commandOutcome: gateway.outcome,
}));
vi.mock('../../infra/audit.js', async (original) => {
  const actual = await original<typeof import('../../infra/audit.js')>();
  return { ...actual, writeAudit: vi.fn(actual.writeAudit) };
});

const { db } = await import('../../db/client.js');
const { audit, commandTemplateRun, unitCommand, unitGroup, unitGroupMember, user, vehicle } =
  await import('../../db/schema.js');
const { limits } = await import('../../config/limits.js');
const { DAY_MS } = await import('../../config/time.js');
const { writeAudit } = await import('../../infra/audit.js');
const { deps } = await import('../../ports/index.js');
const { dispatchCommands, runTemplate, saveTemplate } = await import('./index.js');

const pooled = it.skipIf(deps().database.singleConnection);
const actor = { id: 'owner', name: 'Owner', role: 'owner' as const };
const units = ['w1', 'w2', 'w3'];
const group = { kind: 'group' as const, groupId: 'whole' };

await db.insert(user).values({
  id: 'owner',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  passwordHash: '-',
});
await db.insert(vehicle).values(
  units.map((id) => ({
    id,
    ident: id,
    name: `Truck ${id}`,
    protocol: 'teltonika' as const,
    model: 'FMB920',
    connected: true,
  })),
);
await db.insert(unitGroup).values([
  { id: 'whole', name: 'Whole' },
  { id: 'same', name: 'Same units' },
]);
await db
  .insert(unitGroupMember)
  .values(['whole', 'same'].flatMap((groupId) => units.map((unitId) => ({ groupId, unitId }))));
const template = await saveTemplate(
  { name: 'reboot', protocol: 'teltonika', profiles: ['FMB920'], templateName: 'Restart' },
  actor,
);

const send = (id: string, options = {}, target: Parameters<typeof runTemplate>[1] = group) =>
  runTemplate(template.id, target, 1, actor, { id, ...options });
const commands = () => db.select().from(unitCommand).where(inArray(unitCommand.vehicleId, units));
const logged = (id: string) =>
  db
    .select()
    .from(audit)
    .where(and(eq(audit.action, 'commands.template.run'), eq(audit.target, id)));
const forget = (id: string) => db.delete(audit).where(eq(audit.target, id));

beforeEach(async () => {
  await db.delete(unitCommand);
  gateway.on = false;
  gateway.ask.mockReset();
  gateway.outcome.mockReset().mockResolvedValue({ kind: 'answered', text: 'ok', rttMs: 5 });
});
afterEach(() => vi.mocked(writeAudit).mockClear());

it('leaves nothing of a send that stopped before it was stored, and the repeat sends it once', async () => {
  const id = randomUUID();
  vi.mocked(writeAudit).mockRejectedValueOnce(new Error('the server stopped'));
  await expect(send(id)).rejects.toThrow('the server stopped');
  expect(await commands()).toEqual([]);
  expect(await db.select().from(commandTemplateRun).where(eq(commandTemplateRun.id, id))).toEqual(
    [],
  );

  const run = await send(id);
  expect(run!.targets.map((one) => [one.unitId, one.state])).toEqual(
    units.map((unit) => [unit, 'queued']),
  );
  expect(await commands()).toHaveLength(units.length);
  expect(await logged(id)).toHaveLength(1);
});

it('leaves commands the sweep sends when the server stops while sending', async () => {
  gateway.on = true;
  gateway.ask.mockRejectedValue(new Error('the connection was cut'));
  const run = await send(randomUUID());
  expect(run!.targets.every((one) => one.commandId !== null)).toBe(true);

  gateway.ask.mockResolvedValue({});
  const later = new Date(Date.now() + limits.commands.stuckAfter + 1000);
  await dispatchCommands(later);
  expect((await commands()).map((one) => one.state)).toEqual(units.map(() => 'answered'));
});

it('counts the tries the sweep made while the group was still being sent', async () => {
  gateway.on = true;
  gateway.outcome.mockResolvedValue({ kind: 'retry', error: null });
  // While the first unit is asked, the sweep spends all but one of the last unit's tries.
  gateway.ask.mockImplementationOnce(async () => {
    await db
      .update(unitCommand)
      .set({ attempts: limits.commands.attempts - 1 })
      .where(eq(unitCommand.vehicleId, 'w3'));
    return {};
  });
  await send(randomUUID());
  const last = (await commands()).find((one) => one.vehicleId === 'w3');
  expect(last).toMatchObject({ state: 'failed', attempts: limits.commands.attempts });
});

it('writes a missing log entry once on a repeat, from the stored run, and sends nothing', async () => {
  const id = randomUUID();
  await send(id);
  const [first] = await logged(id);
  await forget(id);
  await db.update(unitCommand).set({ state: 'answered', reply: 'ok' });
  await db.update(vehicle).set({ name: 'Renamed' }).where(eq(vehicle.id, 'w1'));
  try {
    await send(id);
    await send(id);
  } finally {
    await db.update(vehicle).set({ name: 'Truck w1' }).where(eq(vehicle.id, 'w1'));
  }
  const again = await logged(id);
  expect(again).toHaveLength(1);
  expect(again[0]).toMatchObject({ actorId: 'owner', actorName: 'Owner', detail: first!.detail });
  expect(await commands()).toHaveLength(units.length);
});

it('does not log again a run older than the log is kept', async () => {
  const id = randomUUID();
  await send(id);
  await forget(id);
  await db
    .update(commandTemplateRun)
    .set({ createdAt: new Date(Date.now() - (limits.retention.auditDays + 1) * DAY_MS) })
    .where(eq(commandTemplateRun.id, id));
  await send(id);
  expect(await logged(id)).toEqual([]);
});

it('refuses a send whose receivers changed since the check, and takes one that names none', async () => {
  await db.update(vehicle).set({ model: 'Other' }).where(eq(vehicle.id, 'w3'));
  const checked = { checkedUnitIds: units, checkedReceiverIds: ['w1', 'w2'] };
  expect((await send(randomUUID(), checked))!.targets.map((one) => one.compatible)).toEqual([
    true,
    true,
    false,
  ]);
  await db.delete(unitCommand);

  // The unit shown under "Will not receive it" can take the command by the time it is sent.
  await db.update(vehicle).set({ model: 'FMB920' }).where(eq(vehicle.id, 'w3'));
  await expect(send(randomUUID(), checked)).rejects.toThrow(
    'the units that can take the command changed since the check',
  );
  expect(await commands()).toEqual([]);

  const old = await send(randomUUID(), { checkedUnitIds: units });
  expect(old!.targets.every((one) => one.compatible)).toBe(true);
});

pooled('sends once when the same id arrives several times together', async () => {
  const id = randomUUID();
  const runs = await Promise.all(Array.from({ length: 6 }, () => send(id)));
  expect(
    new Set(runs.map((run) => JSON.stringify(run!.targets.map((one) => one.commandId)))).size,
  ).toBe(1);
  expect(await commands()).toHaveLength(units.length);
  expect(await logged(id)).toHaveLength(1);
});

pooled('answers a repeat at once while the first send still waits for a device', async () => {
  const id = randomUUID();
  gateway.on = true;
  let answer!: () => void;
  gateway.ask.mockReturnValue(
    new Promise((done) => {
      answer = () => done({});
    }),
  );
  const first = send(id);
  await vi.waitFor(() => expect(gateway.ask).toHaveBeenCalled());
  const repeat = await send(id);
  expect(repeat!.targets.map((one) => [one.state, one.refusal])).toEqual([
    ['sent', null],
    ['queued', null],
    ['queued', null],
  ]);
  answer();
  expect((await first)!.targets.map((one) => one.state)).toEqual(units.map(() => 'answered'));
  expect(gateway.ask).toHaveBeenCalledTimes(units.length);
  expect(await commands()).toHaveLength(units.length);
});

pooled('writes one missing log entry when several repeats arrive together', async () => {
  const id = randomUUID();
  await send(id);
  await forget(id);
  await Promise.all(Array.from({ length: 6 }, () => send(id)));
  expect(await logged(id)).toHaveLength(1);
  expect(await commands()).toHaveLength(units.length);
});

pooled('sends to two groups of the same units at once without a deadlock', async () => {
  const other = await saveTemplate(
    {
      name: 'position.request',
      protocol: 'teltonika',
      profiles: ['FMB920'],
      templateName: 'Where',
    },
    actor,
  );
  const runs = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      i % 2
        ? send(randomUUID())
        : runTemplate(other.id, { kind: 'group', groupId: 'same' }, 1, actor),
    ),
  );
  for (const run of runs) expect(run!.targets.every((one) => one.compatible)).toBe(true);
});
