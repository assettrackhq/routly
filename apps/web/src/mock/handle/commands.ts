// Commands in the demo: a few saved ones, and an answer to a sent one that goes to no device.
import {
  COMMAND_ACTION,
  type CommandTemplate,
  type CommandTemplateCheck,
  type CommandTemplateCheckUnit,
  type CommandTemplateRun,
  type CommandTemplateTarget,
  can,
  compatibility,
  displacedBy,
  type GroupCommandTemplates,
  namedMenu,
  refusalSentence,
  resolveCommands,
  snapshotOf,
} from '@routly/contract';
import { me, unitGroups, units } from '../fixtures';
import {
  openOf,
  questionOf,
  RUNS,
  SENT,
  sent,
  TEMPLATES,
  targetsOf,
  WAITING_LIMIT,
} from './commandState.js';
import type { Body } from './index.js';
import * as removals from './templateRefusals.js';

let RUN_COUNT = 0;
const allowed = () => TEMPLATES.filter((t) => can(me.role, COMMAND_ACTION[t.command]));
function planFor(members: typeof units, template: CommandTemplate, body: Body) {
  if (body.selection === undefined) return null;
  const rows = allowed();
  const plan = resolveCommands(members, rows, template.name);
  if (
    body.kind !== 'group' ||
    !rows.includes(template) ||
    template.revision !== body.revision ||
    plan.selection !== body.selection
  )
    return conflict('this template was changed; read its new revision');
  return plan;
}

function checkAnswer(
  template: CommandTemplate,
  body: Body,
): CommandTemplateCheck | Response | undefined {
  const members = targetsOf(body);
  if (!members) return undefined;
  const plan = planFor(members, template, body);
  if (plan instanceof Response) return plan;
  const receivesNow: CommandTemplateCheckUnit[] = [];
  const queued: CommandTemplateCheckUnit[] = [];
  const refused: CommandTemplateCheckUnit[] = [];
  for (const unit of members) {
    const chosen = plan ? plan.matches.get(unit.id) : template;
    const refusal = plan
      ? (plan.reasons.get(unit.id) ?? null)
      : compatibility(unit, template.command, template.protocol, template.profiles);
    const base: CommandTemplateCheckUnit = {
      unitId: unit.id,
      unitName: unit.name,
      protocol: unit.protocol ?? unit.expectedProtocol,
      speed: unit.position.speed ?? 0,
      refusal,
      removed: [],
      replaced: [],
    };
    if (!chosen || refusal) {
      refused.push(base);
      continue;
    }
    const next = questionOf(chosen);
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

function sameMembers(checked: unknown[], members: { id: string }[]): boolean {
  const set = new Set(checked.filter((one): one is string => typeof one === 'string'));
  return set.size === members.length && members.every((unit) => set.has(unit.id));
}

function freshRun(run: CommandTemplateRun): CommandTemplateRun {
  return {
    ...run,
    targets: run.targets.map((one) => {
      const command = one.commandId ? SENT.find((c) => c.id === one.commandId) : null;
      return command
        ? { ...one, state: command.state, reply: command.reply, error: command.error }
        : one;
    }),
  };
}

function runAnswer(
  template: CommandTemplate,
  body: Body,
): CommandTemplateRun | Response | undefined {
  const groupId = body.kind === 'group' ? String(body.groupId) : null;
  RUN_COUNT += 1;
  const id =
    typeof body.id === 'string' && body.id
      ? body.id
      : `r${Date.now().toString(36)}-${RUN_COUNT.toString(36)}`;
  const known = RUNS.get(id);
  if (known) {
    if (
      !!known.byName !== (body.selection !== undefined) ||
      known.templateId !== template.id ||
      known.groupId !== groupId ||
      (groupId === null && (known.unitIds.length !== 1 || known.unitIds[0] !== body.unitId))
    )
      return conflict('this run id belongs to another command; choose a new id');
    return freshRun(known);
  }
  const members = targetsOf(body);
  if (!members) return undefined;
  const plan = planFor(members, template, body);
  if (plan instanceof Response) return plan;
  if (
    plan &&
    (!body.id ||
      !Array.isArray(body.checkedUnitIds) ||
      !Array.isArray(body.checkedReceiverIds) ||
      !body.expectedRemovals)
  )
    return conflict('check the group again');
  if (body.kind === 'group' && Array.isArray(body.checkedUnitIds)) {
    if (!sameMembers(body.checkedUnitIds, members))
      return conflict('the group changed since the check; check it again before sending');
  }
  if (body.kind === 'group' && Array.isArray(body.checkedReceiverIds)) {
    const receivers = members.filter((unit) =>
      plan
        ? plan.matches.has(unit.id)
        : compatibility(unit, template.command, template.protocol, template.profiles) === null,
    );
    if (!sameMembers(body.checkedReceiverIds, receivers))
      return conflict(
        'the units that can take the command changed since the check; check it again before sending',
      );
  }
  const exclusion = removals.excludedOf(members, template, body, plan?.matches);
  if (exclusion instanceof Response) return exclusion;
  const group = groupId ? unitGroups.find((one) => one.id === groupId) : null;
  const targets: CommandTemplateTarget[] = [];
  for (const unit of members) {
    if (exclusion.has(unit.id)) continue;
    const chosen = plan ? plan.matches.get(unit.id) : template;
    const reason = plan
      ? plan.reasons.get(unit.id)
      : compatibility(unit, template.command, template.protocol, template.profiles);
    if (!chosen || reason) {
      targets.push(
        removals.refusedTarget(
          unit,
          refusalSentence(unit.name, reason ?? 'has no matching saved command'),
        ),
      );
      continue;
    }
    const match = plan ? { matched: snapshotOf(chosen) } : {};
    const expected = removals.expectedRemovalsOf(body, unit.id);
    if (
      expected !== undefined &&
      removals.queueChanged(openOf(unit.id), questionOf(chosen), WAITING_LIMIT, expected)
    ) {
      targets.push({ ...removals.refusedTarget(unit, removals.CHANGED_QUEUE), ...match });
      continue;
    }
    const command = sent(unit.id, chosen.command, chosen.properties ?? {}, {
      template: { id: chosen.id, name: chosen.name },
      group: group ? { id: group.id, name: group.name } : null,
    });
    targets.push({
      ...match,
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
    ...(plan ? { byName: true } : {}),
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
    ...(plan ? {} : { properties: template.properties ?? {} }),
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
    if (query.get('byName') === '1')
      return { templates: namedMenu(members, allowed()), units: members.length };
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
      const command = SENT.find((c) => c.id === seg[3] && c.vehicleId === one);
      if (!command) return Response.json({ error: 'No such command' }, { status: 404 });
      if (command.state === 'queued') command.state = 'cancelled';
      return command;
    }
    return sent(one ?? '', String(body.name), body.properties);
  }
  if (root !== 'commands' || one !== 'templates') return undefined;
  if (!two) {
    if (method !== 'POST')
      return { templates: TEMPLATES, total: TEMPLATES.length, page: 1, pageSize: 200 };
    const question = (body.question ?? {}) as Partial<CommandTemplate>;
    const now = new Date().toISOString();
    const made: CommandTemplate = {
      id: `ct${TEMPLATES.length + 1}`,
      name: String(body.name ?? 'Command'),
      command: question.command ?? 'reboot',
      protocol: question.protocol ?? 'jt808',
      profiles: question.profiles?.length ? question.profiles : ['JC450'],
      ...(question.properties === undefined ? {} : { properties: question.properties }),
      revision: 1,
      ownerId: null,
      ownerName: null,
      createdBy: null,
      createdByName: null,
      createdAt: now,
      updatedAt: now,
    };
    TEMPLATES.push(made);
    return made;
  }
  if (two === 'results' && seg[3]) {
    const found = RUNS.get(seg[3]);
    return found ? freshRun(found) : undefined;
  }
  if (two === 'results') {
    const templateId = query.get('templateId');
    const runId = query.get('runId');
    const pageNo = Number(query.get('page') ?? 1);
    const pageSize = Number(query.get('pageSize') ?? 50);
    if (runId) {
      const found = RUNS.get(runId);
      if (!found) return { runs: [], total: 0, page: pageNo, pageSize };
      const current = freshRun(found);
      const targets = current.targets.slice((pageNo - 1) * pageSize, pageNo * pageSize);
      return {
        runs: [{ ...current, targets }],
        total: current.targets.length,
        page: pageNo,
        pageSize,
      };
    }
    const all = [...RUNS.values()]
      .filter(
        (one) =>
          !templateId ||
          (one.byName
            ? one.targets.some((t) => t.matched?.id === templateId)
            : one.templateId === templateId),
      )
      .map(freshRun);
    return {
      runs: all.slice((pageNo - 1) * pageSize, pageNo * pageSize),
      total: all.length,
      page: pageNo,
      pageSize,
    };
  }
  const template = TEMPLATES.find((t) => t.id === two);
  if (!template) return undefined;
  if (seg[3] === 'check') return checkAnswer(template, body);
  if (seg[3] === 'run') return runAnswer(template, body);
  return template;
}
