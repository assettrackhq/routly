// Commands in the demo: a few saved ones, and an answer to a sent one that goes to no device.
import {
  type CommandTemplate,
  type CommandTemplateRun,
  displacedBy,
  type Unit,
  type UnitCommand,
  type UnitCommandBody,
} from '@routly/contract';
import { HOUR_MS } from '@/domain/time';
import { unitGroups, units } from '../fixtures';
import type { Body } from './index.js';

export const WAITING_LIMIT = 10;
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

export const TEMPLATES = [
  saved('ct1', 'Restart after service', { command: 'reboot', profiles: ['JC450'] }),
  saved('ct2', 'Read the report interval', {
    command: 'config.get',
    profiles: ['JC400P'],
    properties: { keys: ['0x0029'] },
  }),
  saved('ct3', 'Ask for its position', { command: 'position.request', profiles: ['JC400P'] }),
];

/** What the demo's units were sent, newest first; a command sent in the demo joins them. */
export const SENT: UnitCommand[] = [];
/** Runs made in the demo, read back with each target's current command state. */
export const RUNS = new Map<string, CommandTemplateRun>();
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

export function targetsOf(body: Body): Unit[] | undefined {
  if (body.kind === 'group') {
    const group = unitGroups.find((one) => one.id === body.groupId);
    if (!group) return undefined;
    return units.filter((unit) => group.unitIds.includes(unit.id));
  }
  const unit = units.find((one) => one.id === body.unitId);
  return unit ? [unit] : undefined;
}

export const questionOf = (template: CommandTemplate): UnitCommandBody =>
  ({ name: template.command, properties: template.properties ?? {} }) as UnitCommandBody;

/** Open commands of a unit, oldest first: by send time, then insertion order for equal times. */
export function openOf(unitId: string) {
  return SENT.filter(
    (one) => one.vehicleId === unitId && (one.state === 'queued' || one.state === 'sent'),
  )
    .reverse()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function sent(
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
