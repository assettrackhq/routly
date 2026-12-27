// Preview is the read half of the saved-command confirmation: never a submission.
import {
  COMMAND_ACTION,
  type CommandName,
  type CommandTemplateGroupPreview,
  type Role,
  type UnitCommands,
} from '@routly/contract';
import { and, count, eq, inArray } from 'drizzle-orm';
import { can } from '../../access/rbac.js';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { unitCommand, unitGroup } from '../../db/schema.js';
import { gatewayConfigured } from '../../infra/gateway.js';
import { listCommands, previewCommandRemovals } from './queue.js';
import { compatibility, previewTargetsOf } from './templateRuns.js';
import {
  readTemplate,
  TemplatePermissionError,
  TemplateTargetLimitError,
  templateBody,
} from './templates.js';

export async function previewTemplateGroup(
  templateId: string,
  groupId: string,
  actor: { role: Role },
): Promise<CommandTemplateGroupPreview | null> {
  // The group check reads only the named group, not every group and its members.
  const [template, group] = await Promise.all([
    readTemplate(templateId),
    db.select({ name: unitGroup.name }).from(unitGroup).where(eq(unitGroup.id, groupId)),
  ]);
  if (!template || !group[0]) return null;
  const action = COMMAND_ACTION[template.command as CommandName];
  if (!can(actor.role, action)) throw new TemplatePermissionError(action);

  const targets = await db.transaction((tx) => previewTargetsOf(tx, { kind: 'group', groupId }));
  if (targets.length > limits.commandTemplateGroup)
    throw new TemplateTargetLimitError(
      `A command template submits at most ${limits.commandTemplateGroup} units at once. Choose a smaller group.`,
    );
  const ids = targets.map((unit) => unit.id);
  const open = ids.length
    ? await db
        .select({ unitId: unitCommand.vehicleId, total: count() })
        .from(unitCommand)
        .where(
          and(inArray(unitCommand.vehicleId, ids), inArray(unitCommand.state, ['queued', 'sent'])),
        )
        .groupBy(unitCommand.vehicleId)
    : [];
  const units = await Promise.all(
    targets.map(async (unit) => {
      const refusal = compatibility(
        unit,
        template.command as CommandName,
        template.protocol,
        template.profiles,
      );
      const rows: Omit<UnitCommands, 'page' | 'pageSize'> =
        refusal === null
          ? await listCommands(unit.id, { offset: 0, limit: 1 }, actor.role)
          : {
              commands: [],
              waiting: [],
              waitingLimit: limits.commands.waiting,
              total: 0,
            };
      const next = templateBody(template);
      const removals = refusal ? [] : await previewCommandRemovals(unit.id, next, actor.role);
      const displaced = new Set(removals.map((one) => one.id));
      return {
        unitId: unit.id,
        unitName: unit.name,
        protocol: unit.protocol ?? unit.expectedProtocol,
        compatible: refusal === null,
        refusal,
        delivery: refusal
          ? null
          : unit.connected &&
              gatewayConfigured() &&
              (open.find((one) => one.unitId === unit.id)?.total ?? 0) === 0
            ? ('now' as const)
            : ('queued' as const),
        // The complete waiting list is also authoritative for excluded targets: an
        // incompatible send must never become a pretext for removing its queue.
        queue: {
          ...rows,
          commands: [...removals, ...rows.commands.filter((one) => !displaced.has(one.id))],
          page: 1,
          pageSize: Math.max(1, removals.length + rows.commands.length),
        },
        removalIds: removals.map((one) => one.id),
      };
    }),
  );
  return {
    groupId,
    group: group[0].name,
    templateName: template.name,
    templateRevision: template.revision,
    units,
    total: units.filter((one) => one.compatible).length,
  };
}
