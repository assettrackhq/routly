// Submit the immutable target snapshot first. Only compatible targets enter the existing command
// queue; an incompatible target is an outcome in its own right and never stops the other units.
import type { CommandState, DeviceProtocol, Role } from '@routly/contract';
import { count, desc, eq, inArray, or } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { commandTemplateRun, commandTemplateTarget, unitCommand } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { enqueueCommand } from './queue.js';
import { compatibility, decideTemplate, refusalSentence, type Target } from './templateDecision.js';
import { type Actor, lockedTemplate, TemplateConflictError } from './templates.js';

export { compatibility } from './templateDecision.js';

type RunRow = typeof commandTemplateRun.$inferSelect;
type TargetRow = typeof commandTemplateTarget.$inferSelect;

export async function runTemplate(
  templateId: string,
  target: Target,
  revision: number,
  actor: Actor & { role: Role },
) {
  const prepared = await db.transaction(async (tx) => {
    const current = await lockedTemplate(tx, templateId);
    const decided = await decideTemplate(tx, current, target, revision, actor.role);
    if ('error' in decided) return decided;
    const { template, body, members } = decided;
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
      const reason = compatibility(unit, template.command, template.protocol, template.profiles);
      return {
        id: newId(),
        runId,
        unitId: unit.id,
        unitName: unit.name,
        protocol: unit.protocol ?? unit.expectedProtocol,
        compatible: reason === null,
        refusal: reason === null ? null : refusalSentence(unit.name, reason),
      };
    });
    if (targets.length) await tx.insert(commandTemplateTarget).values(targets);
    return { data: { runId, template, body, targets } };
  });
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

/** Audit covers every submitted target; the HTTP answer and console remain deliberately paged. */
async function completeTemplateRun(runId: string) {
  return (
    (await templateResults(undefined, 1, limits.commandTemplateGroup, runId, true)).runs[0] ?? null
  );
}

export async function templateRun(runId: string) {
  return (
    (await templateResults(undefined, 1, limits.commandTemplateResults, runId)).runs[0] ?? null
  );
}

export async function templateResults(
  templateId: string | undefined,
  page: number,
  pageSize: number,
  runId?: string,
  wholeRun = false,
) {
  const filter = runId
    ? eq(commandTemplateRun.id, runId)
    : templateId
      ? eq(commandTemplateRun.templateId, templateId)
      : undefined;
  const runs = await db
    .select()
    .from(commandTemplateRun)
    .where(filter)
    .orderBy(desc(commandTemplateRun.createdAt), commandTemplateRun.id)
    .offset(runId ? 0 : (page - 1) * pageSize)
    .limit(runId ? 1 : pageSize);
  const runIds = runs.map((run) => run.id);
  // A run page fetches its newest run's first target page only. Selecting one run pages its
  // targets, so no group membership or outcome is forgotten beyond the pagination boundary.
  const targetPage = runId && !wholeRun ? (page - 1) * pageSize : 0;
  const targetLimit = wholeRun
    ? (runs[0]?.unitIds.length ?? 0)
    : runId
      ? pageSize
      : limits.commandTemplateResults;
  const newest = runId ? runIds : runIds.slice(0, 1);
  const [targets, [total]] = await Promise.all([
    newest.length
      ? db
          .select({ target: commandTemplateTarget, command: unitCommand })
          .from(commandTemplateTarget)
          .leftJoin(
            unitCommand,
            or(
              eq(unitCommand.id, commandTemplateTarget.commandId),
              eq(unitCommand.templateTargetId, commandTemplateTarget.id),
            ),
          )
          .where(inArray(commandTemplateTarget.runId, newest))
          .orderBy(commandTemplateTarget.unitName, commandTemplateTarget.unitId)
          .offset(targetPage)
          .limit(targetLimit)
      : [],
    runId
      ? db
          .select({ n: count() })
          .from(commandTemplateTarget)
          .where(eq(commandTemplateTarget.runId, runId))
      : db.select({ n: count() }).from(commandTemplateRun).where(filter),
  ]);
  const byRun = new Map<string, (typeof targets)[number][]>();
  for (const row of targets) {
    const list = byRun.get(row.target.runId) ?? [];
    list.push(row);
    byRun.set(row.target.runId, list);
  }
  return {
    runs: runs.map((run) => runAnswer(run, byRun.get(run.id) ?? [])),
    total: total?.n ?? 0,
    page,
    pageSize,
  };
}

function runAnswer(
  run: RunRow,
  targets: { target: TargetRow; command: typeof unitCommand.$inferSelect | null }[],
) {
  return {
    id: run.id,
    templateId: run.templateId,
    templateName: run.templateName,
    profiles: run.profiles,
    templateRevision: run.templateRevision,
    groupId: run.groupId,
    unitIds: run.unitIds,
    actorId: run.actorId,
    actorName: run.actorName,
    command: run.command,
    properties: run.properties,
    protocol: run.protocol,
    createdAt: run.createdAt.toISOString(),
    targets: targets.map(({ target, command }) => ({
      unitId: target.unitId,
      unitName: target.unitName,
      protocol: target.protocol as DeviceProtocol | null,
      compatible: target.compatible,
      commandId: target.commandId ?? command?.id ?? null,
      state: (command?.state ?? null) as CommandState | null,
      reply: command?.reply ?? null,
      error: command?.error ?? null,
      refusal: target.refusal,
    })),
  };
}
