// Commands in the demo: a few saved ones, and an answer to a sent one that goes to no device.
import {
  type CommandTemplate,
  type CommandTemplateCheck,
  type CommandTemplateCheckUnit,
  type CommandTemplateRun,
  type CommandTemplateTarget,
  compatibility,
  displacedBy,
  type GroupCommandTemplates,
  refusalSentence,
  type Unit,
  type UnitCommand,
  type UnitCommandBody,
} from '@routly/contract';
import { HOUR_MS } from '@/domain/time';
import { unitGroups, units } from '../fixtures';
import type { Body } from './index.js';
import * as removals from './templateRefusals.js';

const WAITING_LIMIT = 10;
const AT = '2026-01-12T09:00:00.000Z';
const saved = (
  id: string,
  name: string,
  question: Pick<CommandTemplate, 'command' | 'profiles' | 'properties'>,
): CommandTemplate => ({
  id,
  name,
  ...question,
  protocol: 'jt808',
  revision: 1,
  ownerId: null,
  ownerName: null,
  createdBy: null,
  createdByName: null,
  createdAt: AT,
  updatedAt: AT,
});

const TEMPLATES = [
  saved('ct1', 'Restart after service', { command: 'reboot', profiles: ['JC450'] }),
  saved('ct2', 'Read the report interval', {
    command: 'config.get',
    profiles: ['JC400P'],
    properties: { keys: ['0x0029'] },
  }),
  saved('ct3', 'Ask for its position', { command: 'position.request', profiles: ['JC400P'] }),
];

/** What the demo's units were sent, newest first; a command sent in the demo joins them. */
const SENT: UnitCommand[] = [];
/** Runs made in the demo, read back with each target's current command state. */
const RUNS = new Map<string, CommandTemplateRun>();
let RUN_COUNT = 0;
for (const [i, unit] of units.slice(0, 2).entries()) {
  const from = (t: CommandTemplate) => ({ template: { id: t.id, name: t.name } });
  const before = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  sent(
    unit.id,
    'position.request',
    {},
    {
      state: 'failed',
      askedBy: 'Alex Moreno',
      createdAt: before(200 + i),
      error: 'No answer after 3 tries',
      attempts: 3,
    },
  );
  sent(
    unit.id,
    'config.get',
    { keys: ['0x0029'] },
    {
      ...from(TEMPLATES[1]!),
      state: 'cancelled',
      askedBy: 'Sam Rivera',
      createdAt: before(90 + i),
      error: 'queue full',
    },
  );
  sent(
    unit.id,
    'config.get',
    { keys: ['0x0029'] },
    {
      ...from(TEMPLATES[1]!),
      state: 'answered',
      askedBy: 'Alex Moreno',
      createdAt: before(35 + i),
      reply: '0x0029=30',
      rttMs: 840,
    },
  );
}

// As many as may wait, so the demo shows what one more pushes out.
for (let i = WAITING_LIMIT - 1; i >= 0; i -= 1) {
  const from = TEMPLATES[i % TEMPLATES.length]!;
  sent(units[2]!.id, from.command, from.properties, {
    template: { id: from.id, name: from.name },
    askedBy: i % 2 ? 'Alex Moreno' : 'Sam Rivera',
    createdAt: new Date(Date.now() - (i * 26 + 3) * HOUR_MS).toISOString(),
  });
}

function targetsOf(body: Body): Unit[] | undefined {
  if (body.kind === 'group') {
    const group = unitGroups.find((one) => one.id === body.groupId);
    if (!group) return undefined;
    return units.filter((unit) => group.unitIds.includes(unit.id));
  }
  const unit = units.find((one) => one.id === body.unitId);
  return unit ? [unit] : undefined;
}

const questionOf = (template: CommandTemplate): UnitCommandBody =>
  ({ name: template.command, properties: template.properties ?? {} }) as UnitCommandBody;

/** Open commands of a unit, oldest first: by send time, then insertion order for equal times. */
function openOf(unitId: string) {
  return SENT.filter(
    (one) => one.vehicleId === unitId && (one.state === 'queued' || one.state === 'sent'),
  )
    .reverse()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function checkAnswer(template: CommandTemplate, body: Body): CommandTemplateCheck | undefined {
  const members = targetsOf(body);
  if (!members) return undefined;
  const next = questionOf(template);
  const receivesNow: CommandTemplateCheckUnit[] = [];
  const queued: CommandTemplateCheckUnit[] = [];
  const refused: CommandTemplateCheckUnit[] = [];
  for (const unit of members) {
    const refusal = compatibility(unit, template.command, template.protocol, template.profiles);
    const base: CommandTemplateCheckUnit = {
      unitId: unit.id,
      unitName: unit.name,
      protocol: unit.protocol ?? unit.expectedProtocol,
      refusal,
      removed: [],
      replaced: [],
    };
    if (refusal) {
      refused.push(base);
      continue;
    }
    const open = openOf(unit.id);
    const waiting = open.filter((one) => one.state === 'queued');
    const { dropped } = displacedBy(waiting, next, WAITING_LIMIT);
    const { replaced } = displacedBy(open, next, WAITING_LIMIT);
    const gone = new Set([...dropped, ...replaced].map((one) => one.id));
    const ahead = open.filter((one) => !gone.has(one.id));
    const item = { ...base, removed: dropped, replaced };
    if (unit.connected && ahead.length === 0) receivesNow.push(item);
    else queued.push(item);
  }
  return {
    templateId: template.id,
    templateName: template.name,
    templateRevision: template.revision,
    groupId: body.kind === 'group' ? String(body.groupId) : null,
    command: template.command,
    protocol: template.protocol,
    profiles: template.profiles,
    ...(template.properties === undefined ? {} : { properties: template.properties }),
    receivesNow,
    queued,
    refused,
  };
}

const conflict = (error: string) => Response.json({ error }, { status: 409 });

function runAnswer(
  template: CommandTemplate,
  body: Body,
): CommandTemplateRun | Response | undefined {
  const members = targetsOf(body);
  if (!members) return undefined;
  const groupId = body.kind === 'group' ? String(body.groupId) : null;
  RUN_COUNT += 1;
  const id =
    typeof body.id === 'string' && body.id
      ? body.id
      : `r${Date.now().toString(36)}-${RUN_COUNT.toString(36)}`;
  const known = RUNS.get(id);
  if (known) {
    if (known.templateId !== template.id || known.groupId !== groupId)
      return conflict('this run id belongs to another command; choose a new id');
    return known;
  }
  if (body.kind === 'group' && Array.isArray(body.checkedUnitIds)) {
    const checked = new Set(
      body.checkedUnitIds.filter((one): one is string => typeof one === 'string'),
    );
    if (checked.size !== members.length || !members.every((unit) => checked.has(unit.id)))
      return conflict('the group changed since the check; check it again before sending');
  }
  const group = groupId ? unitGroups.find((one) => one.id === groupId) : null;
  const targets: CommandTemplateTarget[] = [];
  for (const unit of members) {
    const reason = compatibility(unit, template.command, template.protocol, template.profiles);
    if (reason) {
      targets.push(removals.refusedTarget(unit, refusalSentence(unit.name, reason)));
      continue;
    }
    const expected = removals.expectedRemovalsOf(body, unit.id);
    if (
      expected !== undefined &&
      removals.queueChanged(openOf(unit.id), questionOf(template), WAITING_LIMIT, expected)
    ) {
      targets.push(removals.refusedTarget(unit, removals.CHANGED_QUEUE));
      continue;
    }
    const command = sent(unit.id, template.command, template.properties ?? {}, {
      template: { id: template.id, name: template.name },
      group: group ? { id: group.id, name: group.name } : null,
    });
    targets.push({
      unitId: unit.id,
      unitName: unit.name,
      protocol: unit.protocol ?? unit.expectedProtocol,
      compatible: true,
      commandId: command.id,
      state: command.state,
      reply: command.reply,
      error: command.error,
      refusal: null,
    });
  }
  const made: CommandTemplateRun = {
    id,
    templateId: template.id,
    templateName: template.name,
    templateRevision: template.revision,
    groupId,
    unitIds: members.map((unit) => unit.id),
    actorId: null,
    actorName: 'Owner',
    command: template.command,
    protocol: template.protocol,
    profiles: template.profiles,
    properties: template.properties ?? {},
    createdAt: new Date().toISOString(),
    targets,
  };
  RUNS.set(made.id, made);
  return made;
}

export function handleCommands(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
  seg: string[],
): unknown {
  if (root === 'unit-groups' && two === 'command-templates' && one) {
    const group = unitGroups.find((entry) => entry.id === one);
    if (!group) return undefined;
    const members = units.filter((unit) => group.unitIds.includes(unit.id));
    const templates = TEMPLATES.map((template) => ({
      ...template,
      canTake: members.filter(
        (unit) =>
          compatibility(unit, template.command, template.protocol, template.profiles) === null,
      ).length,
    })).filter((template) => template.canTake > 0);
    return { templates, units: members.length } satisfies GroupCommandTemplates;
  }
  if (root === 'vehicles' && two === 'commands') {
    if (method === 'GET') {
      const all = SENT.filter((c) => c.vehicleId === one);
      const pageSize = Number(query.get('pageSize') ?? 50);
      const page = Number(query.get('page') ?? 1);
      const waiting = all.filter((c) => c.state === 'queued');
      const commands = [...waiting, ...all.filter((c) => c.state !== 'queued')].slice(
        (page - 1) * pageSize,
        page * pageSize,
      );
      waiting.reverse();
      return { commands, waiting, waitingLimit: WAITING_LIMIT, total: all.length, page, pageSize };
    }
    if (seg[4] === 'cancel') {
      const command = SENT.find((c) => c.id === seg[3]);
      if (command?.state === 'queued') command.state = 'cancelled';
      return command;
    }
    return sent(one ?? '', String(body.name), body.properties);
  }
  if (root !== 'commands' || one !== 'templates') return undefined;
  if (!two) return { templates: TEMPLATES, total: TEMPLATES.length, page: 1, pageSize: 200 };
  if (two === 'results' && seg[3]) {
    const found = RUNS.get(seg[3]);
    if (!found) return undefined;
    return {
      ...found,
      targets: found.targets.map((one) => {
        const command = one.commandId ? SENT.find((c) => c.id === one.commandId) : null;
        return command
          ? { ...one, state: command.state, reply: command.reply, error: command.error }
          : one;
      }),
    };
  }
  const template = TEMPLATES.find((t) => t.id === two);
  if (!template) return undefined;
  if (seg[3] === 'check') return checkAnswer(template, body);
  if (seg[3] === 'run') return runAnswer(template, body);
  return template;
}

function sent(
  vehicleId: string,
  name: string,
  properties: unknown,
  over: Partial<UnitCommand> = {},
): UnitCommand {
  const now = Date.now();
  const command: UnitCommand = {
    id: `c${SENT.length}-${now.toString(36)}`,
    vehicleId,
    name: name as UnitCommand['name'],
    properties: (properties ?? {}) as UnitCommand['properties'],
    state: 'queued',
    attempts: 0,
    askedBy: null,
    template: null,
    group: null,
    removedBy: null,
    reply: null,
    error: null,
    createdAt: new Date(now).toISOString(),
    expiresAt: null,
    sentAt: null,
    answeredAt: null,
    rttMs: null,
    ...over,
  };
  if (command.state === 'queued') makeRoom(command);
  SENT.unshift(command);
  return command;
}

/** The server's rule for a full queue and for a newer switch of the same output. */
function makeRoom(next: UnitCommand) {
  const waiting = openOf(next.vehicleId).filter((c) => c.state === 'queued');
  const { replaced, dropped } = displacedBy(waiting, next, WAITING_LIMIT);
  for (const one of replaced) one.error = 'replaced by a newer switch of this output';
  for (const one of dropped) one.error = 'queue full';
  for (const one of [...replaced, ...dropped]) one.state = 'cancelled';
}
