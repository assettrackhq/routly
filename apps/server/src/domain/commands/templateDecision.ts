// The decision both a template run and its read-only check make: which template revision, whether
// this person may send its command, which target units there are, and whether the group is too big.
import {
  COMMAND_ACTION,
  type CommandName,
  compatibility,
  type DeviceProtocol,
  type Role,
  resolveCommands,
} from '@routly/contract';
import { eq } from 'drizzle-orm';
import { can } from '../../access/rbac.js';
import { limits } from '../../config/limits.js';
import type { Db, Tx } from '../../db/client.js';
import { commandTemplate, unitGroup, unitGroupMember, vehicle } from '../../db/schema.js';
import {
  TemplateExclusionError,
  TemplatePermissionError,
  type TemplateRow,
  TemplateTargetLimitError,
  templateChanged,
} from './templates.js';

export type Target = (
  | { kind: 'unit'; unitId: string }
  | { kind: 'group'; groupId: string; selection?: string }
) & {
  expectedRemovals?: string[];
};
export type Unit = {
  id: string;
  name: string;
  protocol: DeviceProtocol | null;
  expectedProtocol: DeviceProtocol | null;
  model: string;
  connected: boolean;
  speedKmh: number;
};

export { compatibility, refusalSentence } from '@routly/contract';

const unitColumns = {
  id: vehicle.id,
  name: vehicle.name,
  protocol: vehicle.protocol,
  expectedProtocol: vehicle.expectedProtocol,
  model: vehicle.model,
  connected: vehicle.connected,
  speedKmh: vehicle.speedKmh,
};

export async function targetsOf(q: Db | Tx, target: Target, most?: number): Promise<Unit[]> {
  if (target.kind === 'unit')
    return q.select(unitColumns).from(vehicle).where(eq(vehicle.id, target.unitId));
  const members = q
    .select(unitColumns)
    .from(unitGroupMember)
    .innerJoin(vehicle, eq(vehicle.id, unitGroupMember.unitId))
    .where(eq(unitGroupMember.groupId, target.groupId))
    .orderBy(vehicle.name, vehicle.id);
  if (target.selection && most !== undefined) return members.limit(most).for('share');
  return most === undefined ? members : members.limit(most);
}

export type TemplateDecision =
  { template: TemplateRow; members: Unit[] } | { error: 'missing' | 'conflict' };

export async function decideTemplate(
  q: Db | Tx,
  template: TemplateRow | null,
  target: Target,
  revision: number,
  role: Role,
): Promise<TemplateDecision> {
  if (!template) return { error: 'missing' };
  const action = COMMAND_ACTION[template.command as CommandName];
  if (!can(role, action)) throw new TemplatePermissionError(action);
  if (template.revision !== revision) return { error: 'conflict' };
  if (target.kind === 'group') {
    // Lock membership before reading the candidates. A membership insert needs a key-share
    // lock on this group; existing membership and vehicle rows are locked by targetsOf.
    const group = q
      .select({ id: unitGroup.id })
      .from(unitGroup)
      .where(eq(unitGroup.id, target.groupId));
    if (!(await (target.selection ? group.for('update') : group))[0]) return { error: 'missing' };
  }
  const members = await targetsOf(q, target, limits.commandTemplateGroup + 1);
  if (target.kind === 'unit' && !members.length) return { error: 'missing' };
  if (members.length > limits.commandTemplateGroup)
    throw new TemplateTargetLimitError(
      `A command template submits at most ${limits.commandTemplateGroup} units at once. Choose a smaller group.`,
    );
  return { template, members };
}

/** The units a run is stored for once the ones its caller left out are set aside. */
export function withoutExcluded<T extends { unit: Unit; reason: string | null }>(
  members: T[],
  excludedUnitIds: readonly string[] = [],
): T[] {
  if (!excludedUnitIds.length) return members;
  const excluded = new Set(excludedUnitIds);
  const kept = members.filter((one) => !excluded.has(one.unit.id));
  if (members.length - kept.length !== excluded.size)
    throw new TemplateExclusionError('a unit left out of this send is not in the group');
  if (!kept.some((one) => one.reason === null))
    throw new TemplateExclusionError('every unit that can take the command is left out');
  return kept;
}

export function permitted<T extends Pick<TemplateRow, 'command'>>(rows: T[], role: Role) {
  return rows.filter((t) => can(role, COMMAND_ACTION[t.command]));
}

/** Only the server chooses a payload. A changed binding invalidates the entire preview,
 * including units the user removed, before any queue can be touched. */
export async function planFor(
  tx: Tx,
  target: Target,
  decision: Extract<TemplateDecision, { members: Unit[] }>,
  role: Role,
): Promise<{ unit: Unit; chosen: TemplateRow | undefined; reason: string | null }[]> {
  const { template, members } = decision;
  if (target.kind !== 'group' || !target.selection)
    return members.map((unit) => ({
      unit,
      chosen: template,
      reason: compatibility(unit, template.command, template.protocol, template.profiles),
    }));
  const rows = await tx
    .select()
    .from(commandTemplate)
    .where(eq(commandTemplate.name, template.name))
    .orderBy(commandTemplate.id)
    .for('share');
  const plan = resolveCommands(members, permitted(rows, role), template.name);
  if (
    plan.selection !== target.selection ||
    !rows.some((t) => t.id === template.id && t.revision === template.revision)
  )
    throw templateChanged();
  return members.map((unit) => ({
    unit,
    chosen: plan.matches.get(unit.id),
    reason: plan.reasons.get(unit.id) ?? null,
  }));
}
