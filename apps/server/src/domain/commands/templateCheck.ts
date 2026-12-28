// The read-only check before a template run: the same decision the run makes, plus what each
// unit's queue currently does, split into units that receive now, wait, or will not receive it.
// Nothing is inserted, queued, cancelled or audited.
import {
  COMMAND_ACTION,
  type CommandName,
  type CommandTemplateCheck,
  type CommandTemplateCheckUnit,
  displacedBy,
  type GroupCommandTemplates,
  type Role,
} from '@routly/contract';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { can } from '../../access/rbac.js';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { type UnitCommandRow, unitCommand, unitGroup } from '../../db/schema.js';
import { gatewayConfigured } from '../../infra/gateway.js';
import { commandAnswer, withTemplates } from './queue.js';
import {
  compatibility,
  decideTemplate,
  type Target,
  targetsOf,
  type Unit,
} from './templateDecision.js';
import {
  type Actor,
  allTemplates,
  readTemplateIn,
  TemplateConflictError,
  templateAnswer,
} from './templates.js';

type CheckedUnit = {
  unit: Unit;
  refusal: string | null;
};

export async function checkTemplate(
  templateId: string,
  target: Target,
  revision: number,
  actor: Actor & { role: Role },
): Promise<CommandTemplateCheck | null> {
  const done = await db.transaction(async (tx) => {
    const template = await readTemplateIn(tx, templateId);
    const decided = await decideTemplate(tx, template, target, revision, actor.role);
    if ('error' in decided) return decided;
    const { template: found, body, members } = decided;
    const checked: CheckedUnit[] = members.map((unit) => ({
      unit,
      refusal: compatibility(unit, found.command, found.protocol, found.profiles),
    }));
    const compatibleIds = checked.filter((one) => one.refusal === null).map((one) => one.unit.id);
    const openRows = compatibleIds.length
      ? await tx
          .select()
          .from(unitCommand)
          .where(
            and(
              inArray(unitCommand.vehicleId, compatibleIds),
              inArray(unitCommand.state, ['queued', 'sent']),
            ),
          )
          .orderBy(asc(unitCommand.createdAt), asc(unitCommand.id))
      : [];
    const byUnit = new Map<string, UnitCommandRow[]>();
    for (const row of openRows) {
      const list = byUnit.get(row.vehicleId) ?? [];
      list.push(row);
      byUnit.set(row.vehicleId, list);
    }
    const commands = new Map(
      (await withTemplates(openRows)).map((row) => [row.id, commandAnswer(row, actor.role)]),
    );
    const receivesNow: CommandTemplateCheckUnit[] = [];
    const queued: CommandTemplateCheckUnit[] = [];
    const refused: CommandTemplateCheckUnit[] = [];
    for (const one of checked) {
      const base = {
        unitId: one.unit.id,
        unitName: one.unit.name,
        protocol: one.unit.protocol ?? one.unit.expectedProtocol,
        refusal: one.refusal,
        removed: [],
        replaced: [],
      };
      if (one.refusal !== null) {
        refused.push(base);
        continue;
      }
      const open = byUnit.get(one.unit.id) ?? [];
      const waiting = open.filter((row) => row.state === 'queued');
      const { dropped } = displacedBy(waiting, body, limits.commands.waiting);
      const { replaced } = displacedBy(open, body, limits.commands.waiting);
      const gone = new Set([...dropped, ...replaced].map((row) => row.id));
      const ahead = open.filter((row) => !gone.has(row.id));
      const item = {
        ...base,
        removed: dropped.flatMap((row) => {
          const command = commands.get(row.id);
          return command ? [command] : [];
        }),
        replaced: replaced.flatMap((row) => {
          const command = commands.get(row.id);
          return command ? [command] : [];
        }),
      };
      if (one.unit.connected && ahead.length === 0 && gatewayConfigured()) receivesNow.push(item);
      else queued.push(item);
    }
    return {
      data: {
        templateId: found.id,
        templateName: found.name,
        templateRevision: found.revision,
        groupId: target.kind === 'group' ? target.groupId : null,
        command: found.command,
        protocol: found.protocol,
        profiles: found.profiles,
        properties: found.properties,
        receivesNow,
        queued,
        refused,
      },
    };
  });
  if ('error' in done) {
    if (done.error === 'conflict')
      throw new TemplateConflictError('this template was changed; read its new revision');
    return null;
  }
  return done.data;
}

/** The templates at least one member of the group can take and this person may send, with counts. */
export async function listGroupTemplates(
  groupId: string,
  actor: Actor & { role: Role },
): Promise<GroupCommandTemplates | null> {
  const [group] = await db
    .select({ id: unitGroup.id })
    .from(unitGroup)
    .where(eq(unitGroup.id, groupId));
  if (!group) return null;
  const units = await targetsOf(db, { kind: 'group', groupId });
  const rows = await allTemplates();
  const templates = rows
    .filter((row) => can(actor.role, COMMAND_ACTION[row.command as CommandName]))
    .map((row) => ({
      ...templateAnswer(row),
      canTake: units.filter(
        (unit) => compatibility(unit, row.command, row.protocol, row.profiles) === null,
      ).length,
    }))
    .filter((row) => row.canTake > 0);
  return { templates, units: units.length };
}
