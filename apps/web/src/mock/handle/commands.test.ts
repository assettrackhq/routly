import {
  type CommandTemplateCheck,
  type CommandTemplateRun,
  displacedBy,
  type UnitCommand,
  type UnitCommands,
} from '@routly/contract';
import { expect, it, vi } from 'vitest';
import { unitGroups, units } from '../fixtures';
import { handleCommands } from './commands.js';

const ask = (method: string, body = {}, unit = 'demo') =>
  handleCommands('vehicles', method, unit, 'commands', new URLSearchParams(), body, []);
const list = (unit?: string) => ask('GET', {}, unit) as UnitCommands;
const template = (id: string, action: string, body = {}) =>
  handleCommands('commands', 'POST', 'templates', id, new URLSearchParams(), body, [
    'commands',
    'templates',
    id,
    action,
  ]);
const result = (id: string) =>
  handleCommands('commands', 'GET', 'templates', 'results', new URLSearchParams(), {}, [
    'commands',
    'templates',
    'results',
    id,
  ]) as CommandTemplateRun | undefined;

it('removes the oldest waiting command of a full queue, as the server does', () => {
  const first = ask('POST', { name: 'position.request' }) as UnitCommand;
  while (list().waiting.length < list().waitingLimit) ask('POST', { name: 'reboot' });
  const { waiting, waitingLimit } = list();
  expect(displacedBy(waiting, { name: 'reboot' }, waitingLimit).dropped).toEqual([first]);

  ask('POST', { name: 'reboot' });
  expect(list().waiting).toHaveLength(waitingLimit);
  expect(list().commands.find((one) => one.id === first.id)).toMatchObject({
    state: 'cancelled',
    error: 'queue full',
  });
});

it('starts one unit with a full queue, whose oldest goes when one more is sent', () => {
  const { id } = units[2]!;
  const { commands, waiting, waitingLimit } = list(id);
  expect(waiting).toHaveLength(waitingLimit);
  expect(commands).toHaveLength(waitingLimit);

  ask('POST', { name: 'reboot' }, id);
  expect(list(id).waiting).toHaveLength(waitingLimit);
  expect(list(id).waiting).not.toContain(waiting[0]);
  expect(list(id).commands.at(-1)).toMatchObject({ id: waiting[0]!.id, error: 'queue full' });
});

it('orders waiting commands by insertion when their send times match, as a run removes them', () => {
  const fixed = Date.parse('2026-02-01T00:00:00.000Z');
  const now = vi.spyOn(Date, 'now').mockReturnValue(fixed);
  try {
    let fillers = 0;
    while (true) {
      const filler = ask('POST', { name: 'reboot' }, 'v10') as UnitCommand;
      const number = Number(filler.id.slice(1).split('-')[0]);
      fillers += 1;
      if (/^9+$/.test(String(number + 1))) break;
      if (fillers > 2000) throw new Error('could not reach an id width boundary');
    }
    const { waitingLimit } = list('v9');
    const waiting = Array.from(
      { length: waitingLimit },
      () => ask('POST', { name: 'reboot' }, 'v9') as UnitCommand,
    );
    expect(waiting[0]!.id > waiting[1]!.id).toBe(true);

    const checked = template('ct1', 'check', {
      kind: 'unit',
      unitId: 'v9',
    }) as CommandTemplateCheck;
    const target = checked.queued.find((one) => one.unitId === 'v9')!;
    const removed = target.removed.map((one) => one.id);
    expect(removed).toEqual([waiting[0]!.id]);

    template('ct1', 'run', {
      kind: 'unit',
      unitId: 'v9',
      revision: checked.templateRevision,
      expectedRemovals: removed,
    });
    expect(list('v9').commands.find((one) => one.id === waiting[0]!.id)).toMatchObject({
      state: 'cancelled',
      error: 'queue full',
    });
  } finally {
    now.mockRestore();
  }
});

it('gives each demo run its own id within the same millisecond', () => {
  const fixed = Date.parse('2026-02-01T00:00:00.000Z');
  const now = vi.spyOn(Date, 'now').mockReturnValue(fixed);
  try {
    const first = template('ct1', 'run', {
      kind: 'unit',
      unitId: 'v12',
    }) as CommandTemplateRun;
    const second = template('ct1', 'run', {
      kind: 'unit',
      unitId: 'v15',
    }) as CommandTemplateRun;
    expect(second.id).not.toBe(first.id);
    expect(result(first.id)?.unitIds).toEqual(['v12']);
    expect(result(second.id)?.unitIds).toEqual(['v15']);
  } finally {
    now.mockRestore();
  }
});

it('refuses a repeated run id for another unit and reuses it for the same unit', () => {
  const id = 'run-id-unit-check';
  const first = template('ct1', 'run', {
    kind: 'unit',
    unitId: 'v18',
    revision: 1,
    id,
  }) as CommandTemplateRun;
  expect(first.id).toBe(id);
  const commands = list('v18').commands.length;

  const other = template('ct1', 'run', {
    kind: 'unit',
    unitId: 'v21',
    revision: 1,
    id,
  });
  expect(other).toBeInstanceOf(Response);
  expect((other as Response).status).toBe(409);

  const again = template('ct1', 'run', {
    kind: 'unit',
    unitId: 'v18',
    revision: 1,
    id,
  }) as CommandTemplateRun;
  expect(again).toEqual(first);
  expect(again.id).toBe(first.id);
  expect(list('v18').commands).toHaveLength(commands);
});

it('refuses only a group unit whose queue changed since the check', () => {
  const first = units[0]!;
  const other = units[3]!;
  const group = unitGroups.find((one) => one.id === 'g1')!;
  while (list(first.id).waiting.length < list().waitingLimit)
    ask('POST', { name: 'reboot' }, first.id);
  const waiting = list(first.id).waiting;
  expect(waiting).toHaveLength(list().waitingLimit);
  const run = handleCommands(
    'commands',
    'POST',
    'templates',
    'ct2',
    new URLSearchParams(),
    {
      kind: 'group',
      groupId: 'g1',
      revision: 1,
      checkedUnitIds: group.unitIds,
      expectedRemovals: { [first.id]: [], [other.id]: [] },
    },
    ['commands', 'templates', 'ct2', 'run'],
  ) as { targets: { unitId: string; compatible: boolean; refusal: string | null }[] };
  expect(run.targets.find((one) => one.unitId === first.id)).toMatchObject({
    compatible: false,
    refusal:
      'The command could not be queued: The queue changed before the command was sent. Read the updated warning and confirm again.',
  });
  expect(run.targets.find((one) => one.unitId === other.id)).toMatchObject({
    compatible: true,
    refusal: null,
  });
  expect(list(first.id).waiting).toContainEqual(waiting[0]);
});

it('answers a repeated group run after its group was removed and refuses the id for another group', () => {
  const group = unitGroups.find((one) => one.id === 'g1')!;
  const index = unitGroups.indexOf(group);
  const body = {
    kind: 'group',
    groupId: 'g1',
    revision: 1,
    id: 'run-id-removed-group',
  };
  const first = template('ct2', 'run', body) as CommandTemplateRun;
  const counts = Object.fromEntries(group.unitIds.map((id) => [id, list(id).commands.length]));
  unitGroups.splice(index, 1);
  try {
    const again = template('ct2', 'run', body) as CommandTemplateRun;
    expect(again).toEqual(first);
    for (const id of group.unitIds) expect(list(id).commands).toHaveLength(counts[id]!);

    const other = template('ct2', 'run', { ...body, groupId: 'g2' });
    expect(other).toBeInstanceOf(Response);
    expect((other as Response).status).toBe(409);
  } finally {
    unitGroups.splice(index, 0, group);
  }
});

it('refuses a group run when the units that can take it changed since the check', async () => {
  const group = unitGroups.find((one) => one.id === 'g1')!;
  const counts = Object.fromEntries(group.unitIds.map((id) => [id, list(id).commands.length]));
  const body = {
    kind: 'group',
    groupId: 'g1',
    revision: 1,
  };
  const missing = template('ct2', 'run', {
    ...body,
    id: 'run-id-missing-receiver',
    checkedReceiverIds: ['v1'],
  });
  expect(missing).toBeInstanceOf(Response);
  expect((missing as Response).status).toBe(409);
  expect(await (missing as Response).json()).toEqual({
    error:
      'the units that can take the command changed since the check; check it again before sending',
  });
  for (const id of group.unitIds) expect(list(id).commands).toHaveLength(counts[id]!);

  const right = template('ct2', 'run', {
    ...body,
    id: 'run-id-right-receivers',
    checkedReceiverIds: ['v1', 'v4'],
  });
  expect(right).not.toBeInstanceOf(Response);

  const legacy = template('ct2', 'run', {
    ...body,
    id: 'run-id-no-receivers',
  });
  expect(legacy).not.toBeInstanceOf(Response);
});

it('leaves excluded units out of a group run while keeping them in its membership', async () => {
  const group = unitGroups.find((one) => one.id === 'g1')!;
  const counts = () =>
    Object.fromEntries(group.unitIds.map((id) => [id, list(id).commands.length]));
  const before = counts();
  const run = template('ct2', 'run', {
    kind: 'group',
    groupId: 'g1',
    revision: 1,
    id: 'run-id-exclude-v1',
    excludedUnitIds: ['v1'],
  }) as CommandTemplateRun;
  expect(run.unitIds).toEqual(group.unitIds);
  expect(run.targets.find((one) => one.unitId === 'v1')).toBeUndefined();
  expect(run.targets.find((one) => one.unitId === 'v4')).toMatchObject({
    compatible: true,
    commandId: expect.any(String),
  });
  expect(list('v1').commands).toHaveLength(before.v1!);
  expect(list('v4').commands).toHaveLength(before.v4! + 1);

  const after = counts();
  const stranger = template('ct2', 'run', {
    kind: 'group',
    groupId: 'g1',
    revision: 1,
    id: 'run-id-exclude-stranger',
    excludedUnitIds: ['v1', 'elsewhere'],
  });
  expect(stranger).toBeInstanceOf(Response);
  expect((stranger as Response).status).toBe(400);
  expect(await (stranger as Response).json()).toEqual({
    error: 'a unit left out of this send is not in the group',
  });
  for (const id of group.unitIds) expect(list(id).commands).toHaveLength(after[id]!);

  const all = template('ct2', 'run', {
    kind: 'group',
    groupId: 'g1',
    revision: 1,
    id: 'run-id-exclude-receivers',
    excludedUnitIds: ['v1', 'v4'],
  });
  expect(all).toBeInstanceOf(Response);
  expect((all as Response).status).toBe(400);
  expect(await (all as Response).json()).toEqual({
    error: 'every unit that can take the command is left out',
  });
  for (const id of group.unitIds) expect(list(id).commands).toHaveLength(after[id]!);
});

it('answers each unit speed in a check', () => {
  const checked = template('ct1', 'check', {
    kind: 'group',
    groupId: 'g1',
  }) as CommandTemplateCheck;
  const seen = [...checked.receivesNow, ...checked.queued, ...checked.refused];
  expect(seen.map((one) => one.unitId).sort()).toEqual(['v1', 'v3', 'v4']);
  for (const one of seen) {
    const unit = units.find((entry) => entry.id === one.unitId)!;
    expect(one.speed).toBe(unit.position.speed ?? 0);
  }
});

it('resolves the demo group by name and rejects a new collision without touching the queues', async () => {
  const { TEMPLATES } = await import('./commandState.js');
  const base = TEMPLATES[1]!;
  const name = 'Read both';
  const save = (id: string, model: string, key: string) => ({
    ...base,
    name,
    id,
    profiles: [model],
    properties: { keys: [key] },
  });
  const a = save('demo-a', 'JC400P', '0x0029');
  const b = save('demo-b', 'JC450', '0x0028');
  TEMPLATES.push(a, b);
  try {
    const menu = handleCommands(
      'unit-groups',
      'GET',
      'g1',
      'command-templates',
      new URLSearchParams('byName=1'),
      {},
      [],
    ) as import('@routly/contract').GroupCommandTemplates;
    const entries = menu.templates.filter((t) => t.name === name);
    expect(entries).toHaveLength(1);
    const entry = entries[0]!;
    expect(entry.canTake).toBe(3);
    const body = {
      kind: 'group',
      groupId: 'g1',
      revision: entry.revision,
      selection: entry.selection,
    };
    const check = template(entry.id, 'check', body) as CommandTemplateCheck;
    const receivers = [...check.receivesNow, ...check.queued];
    const ids = receivers.map((t) => t.unitId);
    const send = {
      ...body,
      id: 'named-demo',
      checkedUnitIds: ids,
      checkedReceiverIds: ids,
      expectedRemovals: Object.fromEntries(
        receivers.map((t) => [t.unitId, t.removed.map((c) => c.id)]),
      ),
      excludedUnitIds: ['v4'],
    };
    const refused = template(entry.id, 'run', {
      ...send,
      id: 'named-changed',
      expectedRemovals: { v1: ['gone'], v3: ['gone'] },
    }) as CommandTemplateRun;
    expect(refused.targets.find((t) => t.unitId === 'v3')).toMatchObject({
      commandId: null,
      refusal: expect.any(String),
      matched: { id: b.id, properties: b.properties },
    });
    const filtered = handleCommands(
      'commands',
      'GET',
      'templates',
      'results',
      new URLSearchParams({ templateId: b.id }),
      {},
      [],
    );
    expect(filtered).toMatchObject({
      runs: expect.arrayContaining([expect.objectContaining({ id: refused.id })]),
    });
    const run = template(entry.id, 'run', send) as CommandTemplateRun;
    expect(run.targets).toHaveLength(2);
    expect(list('v1').commands.find((c) => c.template?.id === a.id)?.properties).toEqual(
      a.properties,
    );
    expect(list('v3').commands.find((c) => c.template?.id === b.id)?.properties).toEqual(
      b.properties,
    );
    const before = ids.map((id) => list(id).commands);
    TEMPLATES.push({ ...a, id: 'collision' });
    expect((template(entry.id, 'run', { ...send, id: 'stale' }) as Response).status).toBe(409);
    expect(template(entry.id, 'run', send)).toEqual(run);
    expect(ids.map((id) => list(id).commands)).toEqual(before);
  } finally {
    TEMPLATES.splice(TEMPLATES.indexOf(a));
  }
});
