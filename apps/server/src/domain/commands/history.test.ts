import { commandAudit } from '@routly/contract';
import { and, eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { db } from '../../db/client.js';
import {
  commandTemplateTarget,
  unitCommand,
  unitGroup,
  unitGroupMember,
  user,
  vehicle,
} from '../../db/schema.js';
import {
  enqueueCommand,
  removeTemplate,
  resolveCommandHistory,
  runTemplate,
  saveTemplate,
} from './index.js';

const actor = { id: 'owner', name: 'Owner', role: 'owner' as const };
await db.insert(user).values({
  id: actor.id,
  name: 'Owner',
  email: 'owner@example.com',
  role: 'owner',
  passwordHash: 'unused-by-this-domain-test',
});
const unit = (id: string, model = 'FMB920') => ({
  id,
  ident: id,
  name: `Truck ${id}`,
  protocol: 'teltonika' as const,
  model,
});
await db.insert(vehicle).values([unit('h1'), unit('h2'), unit('h3', 'Other')]);
await db.insert(unitGroup).values({ id: 'hg', name: 'North depot' });
await db
  .insert(unitGroupMember)
  .values(['h1', 'h2', 'h3'].map((unitId) => ({ groupId: 'hg', unitId })));
const template = await saveTemplate(
  { name: 'reboot', protocol: 'teltonika', profiles: ['FMB920'], templateName: 'Restart' },
  actor,
);

const row = (action: string, target: string, detail: object) => ({ action, target, detail });
const secret = `fsk_${'a'.repeat(30)}`;
const sentOf = async (...rows: ReturnType<typeof row>[]) =>
  (await resolveCommandHistory(rows)).map((one) =>
    commandAudit.parse((one.detail as { sent: unknown }).sent),
  );

it('says how each unit of a group send stands now, and why one was left out', async () => {
  const { run } = (await runTemplate(template.id, { kind: 'group', groupId: 'hg' }, 1, actor))!;
  const [first] = run.targets;
  await db
    .update(unitCommand)
    .set({ state: 'answered' })
    .where(eq(unitCommand.id, first!.commandId!));
  const [resolved] = await resolveCommandHistory([
    row('commands.template.run', run.id, {
      templateId: template.id,
      templateName: 'Restart',
      targets: [{ unitId: 'h1', state: 'answered' }],
    }),
  ]);
  expect(resolved!.detail).not.toHaveProperty('targets');
  const sent = commandAudit.parse((resolved!.detail as { sent: unknown }).sent);
  expect(sent).toMatchObject({
    template: { id: template.id, name: 'Restart' },
    targets: [
      { unitId: 'h1', unitName: 'Truck h1', state: 'answered', refusal: null },
      { unitId: 'h2', state: 'queued', refusal: null },
      { unitId: 'h3', state: null, refusal: expect.stringContaining('No command was sent') },
    ],
  });
});

it('names the template of a removal written without one, and none for a direct command', async () => {
  const { run } = (await runTemplate(template.id, { kind: 'unit', unitId: 'h2' }, 1, actor))!;
  const id = run.targets[0]!.commandId!;
  await db
    .update(unitCommand)
    .set({ state: 'cancelled', error: 'queue full' })
    .where(eq(unitCommand.id, id));
  const direct = (await enqueueCommand('h2', { name: 'position.request' }, actor))!;
  const [removed, sent] = await sentOf(
    row('unit.command.cancel', 'h2', { commandId: id, name: 'reboot' }),
    row('unit.command', 'h2', { commandId: direct.id, name: 'position.request' }),
  );
  expect(removed).toMatchObject({
    template: { name: 'Restart' },
    targets: [{ unitId: 'h2', state: 'cancelled', error: 'queue full' }],
  });
  expect(sent).toMatchObject({ template: null, targets: [{ unitId: 'h2', state: 'queued' }] });
});

it('has no state for a command that is gone and no id for a deleted template', async () => {
  const gone = await saveTemplate(
    { name: 'reboot', protocol: 'teltonika', profiles: ['FMB920'], templateName: 'Old restart' },
    actor,
  );
  await removeTemplate(gone.id, 1, actor);
  const [lost, deleted] = await sentOf(
    row('unit.command', 'h1', { commandId: 'no-such-command', name: 'reboot' }),
    row('commands.template.write', gone.id, { template: 'deleted', name: 'Old restart' }),
  );
  expect(lost).toMatchObject({ targets: [{ unitId: 'h1', state: null }] });
  expect(deleted).toEqual({ template: { id: null, name: 'Old restart' }, targets: [] });
});

it('leaves every other row alone', async () => {
  const other = row('unit-groups.update', 'hg', { name: 'North depot' });
  expect(await resolveCommandHistory([other])).toEqual([other]);
});

it('hides pasted credentials in names, errors and refusals and leaves ordinary text alone', async () => {
  await db.insert(vehicle).values([
    { ...unit('h4'), name: secret },
    { ...unit('h5'), name: 'fsk_abcd1234' },
  ]);
  await db.insert(unitGroup).values({ id: 'hg2', name: 'Redaction' });
  await db
    .insert(unitGroupMember)
    .values(['h4', 'h5'].map((unitId) => ({ groupId: 'hg2', unitId })));
  const hidden = await saveTemplate(
    {
      name: 'reboot',
      protocol: 'teltonika',
      profiles: ['FMB920'],
      templateName: 'Night mode',
    },
    actor,
  );
  const { run } = (await runTemplate(hidden.id, { kind: 'group', groupId: 'hg2' }, 1, actor))!;
  const h4 = run.targets.find((one) => one.unitId === 'h4')!;
  const h5 = run.targets.find((one) => one.unitId === 'h5')!;
  await db.update(unitCommand).set({ error: secret }).where(eq(unitCommand.id, h4.commandId!));
  await db
    .update(commandTemplateTarget)
    .set({ refusal: secret })
    .where(and(eq(commandTemplateTarget.runId, run.id), eq(commandTemplateTarget.unitId, 'h4')));
  await db
    .update(unitCommand)
    .set({ error: 'No answer after 3 tries' })
    .where(eq(unitCommand.id, h5.commandId!));
  const [sent] = await sentOf(
    row('commands.template.run', run.id, {
      templateId: hidden.id,
      templateName: 'Night mode',
    }),
  );
  expect(sent).toEqual({
    template: { id: hidden.id, name: 'Night mode' },
    targets: [
      { unitId: 'h4', unitName: 'fsk_…', state: 'queued', error: 'fsk_…', refusal: 'fsk_…' },
      {
        unitId: 'h5',
        unitName: 'fsk_abcd1234',
        state: 'queued',
        error: 'No answer after 3 tries',
        refusal: null,
      },
    ],
  });
});

it('never reads a driver note or its driver into the outcome', async () => {
  await db.insert(unitCommand).values({
    id: 'note',
    vehicleId: 'h1',
    name: 'device.message',
    properties: { text: 'Private note', driverId: 'private-driver' },
    state: 'queued',
  });
  const [sent] = await sentOf(row('unit.command', 'h1', { commandId: 'note' }));
  expect(sent).toEqual({
    template: null,
    targets: [{ unitId: 'h1', unitName: null, state: 'queued', error: null, refusal: null }],
  });
});
