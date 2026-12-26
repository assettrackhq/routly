// Commands in the demo: a few saved ones, and an answer to a sent one that goes to no device.
import {
  type CommandTemplate,
  type CommandTemplateRun,
  displacedBy,
  type UnitCommand,
} from '@routly/contract';
import { HOUR_MS } from '@/domain/time';
import { units } from '../fixtures';
import type { Body } from './index.js';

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

export function handleCommands(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
  seg: string[],
): unknown {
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
  const template = TEMPLATES.find((t) => t.id === two);
  if (!template || seg[3] !== 'run') return template;
  const unit = units.find((u) => u.id === body.unitId);
  if (!unit) return undefined;
  const command = sent(unit.id, template.command, template.properties, {
    template: { id: template.id, name: template.name },
  });
  return {
    id: `r${Date.now().toString(36)}`,
    templateId: template.id,
    templateName: template.name,
    templateRevision: template.revision,
    groupId: null,
    unitIds: [unit.id],
    actorId: null,
    actorName: null,
    command: template.command,
    protocol: template.protocol,
    profiles: template.profiles,
    properties: template.properties,
    createdAt: command.createdAt,
    targets: [
      {
        unitId: unit.id,
        unitName: unit.name,
        protocol: unit.protocol,
        compatible: true,
        commandId: command.id,
        state: command.state,
        reply: null,
        error: null,
        refusal: null,
      },
    ],
  } satisfies CommandTemplateRun;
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
  const waiting = SENT.filter((c) => c.vehicleId === next.vehicleId && c.state === 'queued');
  const { replaced, dropped } = displacedBy(waiting.reverse(), next, WAITING_LIMIT);
  for (const one of replaced) one.error = 'replaced by a newer switch of this output';
  for (const one of dropped) one.error = 'queue full';
  for (const one of [...replaced, ...dropped]) one.state = 'cancelled';
}
