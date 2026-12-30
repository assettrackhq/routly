import type { CommandTemplateRun } from '@routly/contract';
import { and, eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import type { Tx } from '../../db/client.js';
import { audit } from '../../db/schema.js';
import { writeAudit } from '../../infra/audit.js';
import { redact } from '../../infra/redact.js';
import type { Actor } from './templates.js';

const RUN_ACTION = 'commands.template.run';

/// The run's one audit row, in the transaction the caller holds: a send whose row cannot be written
/// does not happen. Every accepted target is written as queued, in a late row too; how each ended is
/// read beside the row.
export async function logRun(tx: Tx, run: CommandTemplateRun, actor: Actor): Promise<void> {
  const excluded = run.unitIds.filter((id) => !run.targets.some((one) => one.unitId === id));
  await writeAudit(
    {
      actorId: run.actorId,
      actorName: run.actorName ?? '',
      ip: actor.ip,
      action: RUN_ACTION,
      target: run.id,
      detail: {
        ...(run.byName
          ? { byName: true }
          : {
              templateId: run.templateId,
              revision: run.templateRevision,
              command: run.command,
              protocol: run.protocol,
              properties: run.properties,
              profiles: run.profiles,
            }),
        templateName: run.templateName,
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
export async function logMissingRun(
  tx: Tx,
  id: string,
  actor: Actor,
  templateRun: (id: string) => Promise<CommandTemplateRun | null>,
): Promise<void> {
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
