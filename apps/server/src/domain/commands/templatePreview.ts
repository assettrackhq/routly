// Preview is the read half of the saved-command confirmation: never a submission.
import {
  COMMAND_ACTION,
  type CommandName,
  type CommandTemplateGroupPreview,
  type Role,
} from '@routly/contract';
import { eq } from 'drizzle-orm';
import { can } from '../../access/rbac.js';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { unitGroup } from '../../db/schema.js';
import { gatewayConfigured } from '../../infra/gateway.js';
import { previewCommandQueues } from './queuePreview.js';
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
  const next = templateBody(template);
  const compatibleIds = new Set(
    targets
      .filter(
        (unit) =>
          compatibility(unit, template.command, template.protocol, template.profiles) === null,
      )
      .map((unit) => unit.id),
  );
  // Excluded units keep their queues but may not remove anything. Read them in the same batch.
  const queues = await previewCommandQueues(
    targets.map((unit) => unit.id),
    next,
    actor.role,
  );
  const units = targets.map((unit) => {
    const refusal = compatibility(
      unit,
      template.command as CommandName,
      template.protocol,
      template.profiles,
    );
    const prepared = queues.get(unit.id)!;
    const removals = compatibleIds.has(unit.id) ? prepared.removals : [];
    const rows = prepared.rows;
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
            prepared.open.every((one) => displaced.has(one.id))
          ? ('now' as const)
          : ('queued' as const),
      // The complete waiting list is also authoritative for excluded targets: an
      // incompatible send must never become a pretext for removing its queue.
      queue: {
        ...rows,
        commands: [...removals, ...prepared.rows.commands.filter((one) => !displaced.has(one.id))],
        page: 1,
        pageSize: Math.max(1, removals.length + rows.commands.length),
      },
      removalIds: removals.map((one) => one.id),
    };
  });
  return {
    groupId,
    group: group[0].name,
    templateName: template.name,
    templateRevision: template.revision,
    units,
    total: units.filter((one) => one.compatible).length,
  };
}
