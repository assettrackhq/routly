// A run is stored whole: its targets, their commands in the existing queue and its audit row. An
// incompatible target is an outcome in its own right and never stops the other units.
import type { CommandState, CommandTemplateRun, DeviceProtocol, Role } from '@routly/contract';
import { and, count, desc, eq, inArray, or } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { db, type Tx } from '../../db/client.js';
import { audit, commandTemplateRun, commandTemplateTarget, unitCommand } from '../../db/schema.js';
import { writeAudit } from '../../infra/audit.js';
import { newId } from '../../infra/id.js';
import { failed } from '../../infra/log.js';
import { redact } from '../../infra/redact.js';
import { deliver } from './deliver.js';
import { queueCommand } from './queue.js';
import {
  compatibility,
  decideTemplate,
  refusalSentence,
  type Target,
  withoutExcluded,
} from './templateDecision.js';
import { type Actor, lockedTemplate, TemplateConflictError, templateChanged } from './templates.js';

export { compatibility } from './templateDecision.js';

type RunRow = typeof commandTemplateRun.$inferSelect;
type TargetRow = typeof commandTemplateTarget.$inferSelect;
export type RunOptions = {
  id?: string;
  checkedUnitIds?: readonly string[];
  checkedReceiverIds?: readonly string[];
  expectedRemovals?: Readonly<Record<string, readonly string[]>>;
  excludedUnitIds?: readonly string[];
};

const runIdConflict = () =>
  new TemplateConflictError('this run id belongs to another command; choose a new id');
const membersChanged = () =>
  new TemplateConflictError('the group changed since the check; check it again before sending');

const receiversChanged = () =>
  new TemplateConflictError(
    'the units that can take the command changed since the check; check it again before sending',
  );

const RUN_ACTION = 'commands.template.run';

/// Locked, so repeats of one id take turns.
async function runWithId(tx: Tx, id: string) {
  const [row] = await tx
    .select()
    .from(commandTemplateRun)
    .where(eq(commandTemplateRun.id, id))
    .for('update');
  return row ?? null;
}

function sameRun(
  row: RunRow,
  templateId: string,
  target: Target,
  actor: Pick<Actor, 'id'>,
): boolean {
  if (row.templateId !== templateId || row.actorId !== actor.id) return false;
  if (target.kind === 'group') return row.groupId === target.groupId;
  return row.groupId === null && row.unitIds.length === 1 && row.unitIds[0] === target.unitId;
}

function sameMembers(actual: readonly string[], checked: readonly string[]): boolean {
  const have = [...new Set(actual)].sort();
  const saw = [...new Set(checked)].sort();
  return have.length === saw.length && have.every((id, index) => id === saw[index]);
}

/// The run's one audit row, in the transaction the caller holds: a send whose row cannot be written
/// does not happen. Every accepted target is written as queued, in a late row too; how each ended is
/// read beside the row.
async function logRun(tx: Tx, run: CommandTemplateRun, actor: Actor): Promise<void> {
  const excluded = run.unitIds.filter((id) => !run.targets.some((one) => one.unitId === id));
  await writeAudit(
    {
      actorId: run.actorId,
      actorName: run.actorName ?? '',
      ip: actor.ip,
      action: RUN_ACTION,
      target: run.id,
      detail: {
        templateId: run.templateId,
        templateName: run.templateName,
        revision: run.templateRevision,
        command: run.command,
        protocol: run.protocol,
        properties: run.properties,
        profiles: run.profiles,
        target: run.groupId === null ? { unitId: run.unitIds[0] } : { groupId: run.groupId },
        targets: run.targets.map(({ reply: _, error: __, ...one }) => ({
          ...one,
          state: one.compatible ? 'queued' : null,
        })),
        unitIds: run.unitIds,
        ...(excluded.length && { excludedUnitIds: excluded }),
        sentAt: run.createdAt,
      },
    },
    tx,
  );
}

/// Runs stored before the audit row joined their transaction may lack it. The caller holds the
/// run's row lock, so of two repeats at once the second one finds what the first one wrote. A run
/// older than the log is kept has lost its row to retention, which is not a gap to fill.
async function logMissingRun(tx: Tx, id: string, actor: Actor): Promise<void> {
  const [logged] = await tx
    .select({ id: audit.id })
    .from(audit)
    .where(and(eq(audit.action, RUN_ACTION), eq(audit.target, redact(id))))
    .limit(1);
  if (logged) return;
  const run = await templateRun(id);
  if (run && Date.parse(run.createdAt) > Date.now() - limits.retention.auditDays * DAY_MS)
    await logRun(tx, run, actor);
}

/**
 * Stores the run, the outcome of every target and the audit row in one transaction, then sends. A
 * server that stops before the commit leaves nothing, so repeating the id sends afresh under every
 * check; one that stops after it leaves queued commands, which the dispatch sweep sends.
 */
export async function runTemplate(
  templateId: string,
  target: Target,
  revision: number,
  actor: Actor & { role: Role },
  options: RunOptions = {},
): Promise<CommandTemplateRun | null> {
  const prepared = await db.transaction(async (tx) => {
    const current = await lockedTemplate(tx, templateId);
    if (options.id) {
      const existing = await runWithId(tx, options.id);
      if (existing) {
        if (!sameRun(existing, templateId, target, actor)) throw runIdConflict();
        await logMissingRun(tx, existing.id, actor);
        return { runId: existing.id, queued: [] };
      }
    }
    const decided = await decideTemplate(tx, current, target, revision, actor.role);
    if ('error' in decided) return decided;
    const { template, body, members } = decided;
    const checked = members.map((unit) => ({
      unit,
      reason: compatibility(unit, template.command, template.protocol, template.profiles),
    }));
    if (target.kind === 'group') {
      const ids = (rows: typeof checked) => rows.map((one) => one.unit.id);
      const receivers = checked.filter((one) => one.reason === null);
      if (options.checkedUnitIds && !sameMembers(ids(checked), options.checkedUnitIds))
        throw membersChanged();
      if (options.checkedReceiverIds && !sameMembers(ids(receivers), options.checkedReceiverIds))
        throw receiversChanged();
    }
    const kept = withoutExcluded(checked, options.excludedUnitIds);
    const runId = options.id ?? newId();
    const [inserted] = await tx
      .insert(commandTemplateRun)
      .values({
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
      })
      .onConflictDoNothing({ target: commandTemplateRun.id })
      .returning({ id: commandTemplateRun.id });
    // The template's lock keeps two sends of it apart, so the id was taken by another template's.
    if (!inserted) throw runIdConflict();

    const targets: (typeof commandTemplateTarget.$inferInsert)[] = [];
    const queued: NonNullable<Awaited<ReturnType<typeof queueCommand>>>[] = [];
    // Every unit's queue stays locked until the commit: one order for all sends, or two groups
    // sharing units would wait on each other.
    for (const { unit, reason } of kept.sort((a, b) => (a.unit.id < b.unit.id ? -1 : 1))) {
      const row = {
        id: newId(),
        runId,
        unitId: unit.id,
        unitName: unit.name,
        protocol: unit.protocol ?? unit.expectedProtocol,
      };
      const refuse = (refusal: string) => targets.push({ ...row, compatible: false, refusal });
      if (reason !== null) {
        refuse(refusalSentence(unit.name, reason));
        continue;
      }
      const expectedRemovals =
        target.kind === 'unit'
          ? target.expectedRemovals
          : options.expectedRemovals && [...(options.expectedRemovals[unit.id] ?? [])];
      try {
        // A savepoint of its own: a refused unit takes back its own writes and no other unit's.
        const one = await tx.transaction(() =>
          queueCommand(
            unit.id,
            { ...body, ...(expectedRemovals && { expectedRemovals }) },
            actor,
            undefined,
            row.id,
          ),
        );
        if (one) {
          queued.push(one);
          targets.push({ ...row, compatible: true, commandId: one.row.id });
        } else refuse('The target disappeared before its command was queued. No command was sent.');
      } catch (cause) {
        refuse(`The command could not be queued: ${(cause as Error).message}`);
      }
    }
    if (targets.length) await tx.insert(commandTemplateTarget).values(targets);
    const stored = await templateRun(runId);
    if (!stored) throw new Error('the run just stored cannot be read back');
    await logRun(tx, stored, actor);
    return { runId, queued };
  });
  if ('error' in prepared) {
    if (prepared.error === 'conflict') throw templateChanged();
    return null;
  }
  for (const { row, reach } of prepared.queued) {
    if (!reach) continue;
    // Its command is stored: one that fails here is the sweep's to send, and the rest still go.
    await deliver(row, reach).catch((err: unknown) =>
      failed('a group command not sent at once', err, { commandId: row.id }),
    );
  }
  return templateRun(prepared.runId);
}

/** One submission carries every one of its targets, bounded by the group limit when it was made. */
export async function templateRun(runId: string): Promise<CommandTemplateRun | null> {
  return (
    (await templateResults(undefined, 1, limits.commandTemplateGroup, runId, true)).runs[0] ?? null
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
