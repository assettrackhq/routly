import type { CommandState, DeviceProtocol } from '@routly/contract';
import { count, desc, eq, inArray, or } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { commandTemplateRun, commandTemplateTarget, unitCommand } from '../../db/schema.js';

type RunRow = typeof commandTemplateRun.$inferSelect;
type TargetRow = typeof commandTemplateTarget.$inferSelect;

/** Audit covers every submitted target; the HTTP answer and console remain deliberately paged. */
export async function completeTemplateRun(runId: string) {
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
