// The decision both a template run and its read-only check make: which template revision, whether
// this person may send its command, which target units there are, and whether the group is too big.
import {
  COMMAND_ACTION,
  type CommandName,
  type DeviceProtocol,
  type Role,
  type UnitCommandBody,
} from '@routly/contract';
import { eq } from 'drizzle-orm';
import { can } from '../../access/rbac.js';
import { limits } from '../../config/limits.js';
import type { Db, Tx } from '../../db/client.js';
import { unitGroup, unitGroupMember, vehicle } from '../../db/schema.js';
import {
  TemplateExclusionError,
  TemplatePermissionError,
  type TemplateRow,
  TemplateTargetLimitError,
  templateBody,
} from './templates.js';

export type Target = ({ kind: 'unit'; unitId: string } | { kind: 'group'; groupId: string }) & {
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
  return most === undefined ? members : members.limit(most);
}

export type TemplateDecision =
  | { template: TemplateRow; body: UnitCommandBody; members: Unit[] }
  | { error: 'missing' | 'conflict' };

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
  const body = templateBody(template);
  const missing =
    target.kind === 'unit'
      ? !(await q.select({ id: vehicle.id }).from(vehicle).where(eq(vehicle.id, target.unitId)))[0]
      : !(
          await q
            .select({ id: unitGroup.id })
            .from(unitGroup)
            .where(eq(unitGroup.id, target.groupId))
        )[0];
  if (missing) return { error: 'missing' };
  const members = await targetsOf(q, target, limits.commandTemplateGroup + 1);
  if (members.length > limits.commandTemplateGroup)
    throw new TemplateTargetLimitError(
      `A command template submits at most ${limits.commandTemplateGroup} units at once. Choose a smaller group.`,
    );
  return { template, body, members };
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
