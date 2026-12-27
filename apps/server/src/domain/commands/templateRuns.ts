// Submit the immutable target snapshot first. Only compatible targets enter the existing command
// queue; an incompatible target is an outcome in its own right and never stops the other units.
import {
  COMMAND_ACTION,
  COMMANDS_BY_PROTOCOL,
  type CommandName,
  coversModel,
  type DeviceProtocol,
  type Role,
  type UnitCommandBody,
} from '@routly/contract';
import { and, eq, inArray } from 'drizzle-orm';
import { can } from '../../access/rbac.js';
import { limits } from '../../config/limits.js';
import type { Tx } from '../../db/client.js';
import { db } from '../../db/client.js';
import {
  commandTemplateRun,
  commandTemplateTarget,
  unitCommand,
  unitGroup,
  unitGroupMember,
  vehicle,
} from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { enqueueTemplateGroup } from './groupSubmit.js';
import { enqueueCommand } from './queue.js';
import { completeTemplateRun, templateRun } from './templateResults.js';
import {
  type Actor,
  lockedTemplate,
  TemplateConflictError,
  TemplatePermissionError,
  TemplateTargetLimitError,
  templateBody,
} from './templates.js';

type TemplateUnit = { kind: 'unit'; unitId: string; expectedRemovals?: string[] };
export type TemplateGroup = {
  kind: 'group';
  groupId: string;
  targetUnitIds?: string[];
  expectedRemovals?: Record<string, string[]>;
};
type Target = TemplateUnit | TemplateGroup;
type Unit = {
  id: string;
  name: string;
  protocol: DeviceProtocol | null;
  expectedProtocol: DeviceProtocol | null;
  model: string;
  connected: boolean;
};
const EITHER = new Intl.ListFormat('en', { type: 'disjunction' });

export function compatibility(
  unit: Omit<Unit, 'connected'>,
  command: UnitCommandBody['name'],
  protocol: DeviceProtocol,
  profiles: string[],
) {
  if (!COMMANDS_BY_PROTOCOL[protocol].includes(command))
    return `${unit.name} expects ${protocol}, which does not take ${command}. No command was sent.`;
  const spoken = unit.protocol ?? unit.expectedProtocol;
  if (spoken !== protocol)
    return `${unit.name} speaks ${spoken ?? 'an unknown protocol'}, not ${protocol}. No command was sent.`;
  if (!COMMANDS_BY_PROTOCOL[spoken].includes(command))
    return `${unit.name} speaks ${spoken}, which does not take ${command}. No command was sent.`;
  if (!coversModel(profiles, unit.model))
    return `${unit.name} is model ${unit.model || '(not recorded)'}, not ${EITHER.format(profiles)}. No command was sent.`;
  return null;
}

const unitColumns = {
  id: vehicle.id,
  name: vehicle.name,
  protocol: vehicle.protocol,
  expectedProtocol: vehicle.expectedProtocol,
  model: vehicle.model,
  connected: vehicle.connected,
};
export async function previewTargetsOf(tx: Tx, target: Target): Promise<Unit[]> {
  if (target.kind === 'unit')
    return tx.select(unitColumns).from(vehicle).where(eq(vehicle.id, target.unitId));
  return tx
    .select(unitColumns)
    .from(unitGroupMember)
    .innerJoin(vehicle, eq(vehicle.id, unitGroupMember.unitId))
    .where(
      and(
        eq(unitGroupMember.groupId, target.groupId),
        target.kind === 'group' && target.targetUnitIds?.length
          ? inArray(unitGroupMember.unitId, target.targetUnitIds)
          : undefined,
      ),
    )
    .orderBy(vehicle.name, vehicle.id)
    .limit(limits.commandTemplateGroup + 1);
}

export async function runTemplate(
  templateId: string,
  target: Target,
  revision: number,
  actor: Actor & { role: Role },
) {
  const prepare = async (tx: Tx) => {
    const template = await lockedTemplate(tx, templateId);
    if (!template) return { error: 'missing' as const };
    const action = COMMAND_ACTION[template.command as CommandName];
    if (!can(actor.role, action)) throw new TemplatePermissionError(action);
    if (template.revision !== revision) return { error: 'conflict' as const };
    const body = templateBody(template);
    const missing =
      target.kind === 'unit'
        ? !(
            await tx.select({ id: vehicle.id }).from(vehicle).where(eq(vehicle.id, target.unitId))
          )[0]
        : !(
            await tx
              .select({ id: unitGroup.id })
              .from(unitGroup)
              .where(eq(unitGroup.id, target.groupId))
          )[0];
    if (missing) return { error: 'missing' as const };
    const members = await previewTargetsOf(tx, target);
    if (members.length > limits.commandTemplateGroup)
      throw new TemplateTargetLimitError(
        `A command template submits at most ${limits.commandTemplateGroup} units at once. Choose a smaller group.`,
      );
    if (target.kind === 'group' && target.targetUnitIds !== undefined) {
      const chosen = new Set(target.targetUnitIds);
      const group = await previewTargetsOf(tx, { kind: 'group', groupId: target.groupId });
      if (
        chosen.size === 0 ||
        chosen.size !== target.targetUnitIds.length ||
        chosen.size !== members.length ||
        [...chosen].some((id) => !group.some((unit) => unit.id === id))
      )
        throw new TemplateConflictError('The chosen units changed. Read the group targets again.');
      if (
        target.expectedRemovals === undefined ||
        members.length !== Object.keys(target.expectedRemovals).length ||
        members.some((unit) => !Array.isArray(target.expectedRemovals?.[unit.id]))
      )
        throw new TemplateConflictError('Read the targets and their queues again.');
    }
    const runId = newId();
    await tx.insert(commandTemplateRun).values({
      id: runId,
      templateId,
      templateRevision: template.revision,
      templateName: template.name,
      profiles: template.profiles,
      groupId: target.kind === 'group' ? target.groupId : null,
      unitIds: members.map((one) => one.id),
      actorId: actor.id,
      actorName: actor.name,
      command: template.command,
      protocol: template.protocol,
      properties: template.properties,
    });
    const targets = members.map((unit) => {
      const refusal = compatibility(unit, template.command, template.protocol, template.profiles);
      return {
        id: newId(),
        runId,
        unitId: unit.id,
        unitName: unit.name,
        protocol: unit.protocol ?? unit.expectedProtocol,
        compatible: refusal === null,
        refusal,
      };
    });
    if (targets.length) await tx.insert(commandTemplateTarget).values(targets);
    return { data: { runId, template, body, targets } };
  };
  if (target.kind === 'group' && target.targetUnitIds !== undefined) {
    return db.transaction(async (tx) => {
      const prepared = await prepare(tx);
      if ('error' in prepared) {
        if (prepared.error === 'conflict')
          throw new TemplateConflictError('this template was changed; read its new revision');
        return null;
      }
      const { body, targets, template } = prepared.data;
      await enqueueTemplateGroup({
        targets,
        template,
        body,
        removals: target.expectedRemovals!,
        actor,
      });
      const audit = await completeTemplateRun(prepared.data.runId);
      const run = await templateRun(prepared.data.runId);
      return run && audit ? { run, audit, template, target } : null;
    });
  }
  const prepared = await db.transaction(prepare);
  if ('error' in prepared) {
    if (prepared.error === 'conflict')
      throw new TemplateConflictError('this template was changed; read its new revision');
    return null;
  }
  const { body, targets, template } = prepared.data;
  for (const row of targets.filter((one) => one.compatible)) {
    try {
      const expected =
        target.kind === 'unit' && target.expectedRemovals !== undefined
          ? { expectedRemovals: target.expectedRemovals }
          : {};
      const sent = await enqueueCommand(
        row.unitId,
        { ...body, ...expected },
        actor,
        undefined,
        row.id,
      );
      if (sent)
        await db
          .update(commandTemplateTarget)
          .set({ commandId: sent.id })
          .where(eq(commandTemplateTarget.id, row.id));
      else
        await db
          .update(commandTemplateTarget)
          .set({
            compatible: false,
            refusal: 'The target disappeared before its command was queued. No command was sent.',
          })
          .where(eq(commandTemplateTarget.id, row.id));
    } catch (cause) {
      // INSERT commits first. Reconcile its immutable backlink without emitting a fabricated
      // refusal or retrying dispatch when only the target UPDATE failed.
      const [queued] = await db
        .select({ id: unitCommand.id })
        .from(unitCommand)
        .where(eq(unitCommand.templateTargetId, row.id))
        .limit(1);
      if (!queued)
        await db
          .update(commandTemplateTarget)
          .set({
            compatible: false,
            refusal: `The command could not be queued: ${(cause as Error).message}`,
          })
          .where(eq(commandTemplateTarget.id, row.id));
    }
  }
  const audit = await completeTemplateRun(prepared.data.runId);
  const run = await templateRun(prepared.data.runId);
  return run && audit ? { run, audit, template, target } : null;
}
