// What became of the commands an audit row names. The row itself is never changed: the current
// state goes beside it, as `detail.sent`.
import type { CommandAudit } from '@routly/contract';
import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import {
  commandTemplate,
  commandTemplateRun,
  commandTemplateTarget,
  unitCommand,
} from '../../db/schema.js';
import { scrub } from '../../infra/redact.js';

type AuditRow = { action: string; target: string | null; detail: unknown };
type Detail = Record<string, unknown>;
type Named = { id: string; name: string };

const RUN = 'commands.template.run';
const WRITE = 'commands.template.write';
const ours = (action: string) =>
  action === RUN || action === WRITE || /^unit\.command(\.|$)/.test(action);

/// The template as the row named it; rows from before that was written have none.
const written = ({ action, target, detail }: AuditRow): Named | null => {
  const d = (detail ?? {}) as Detail;
  const [id, name] = action === WRITE ? [target, d.name] : [d.templateId, d.templateName];
  return typeof id === 'string' && typeof name === 'string' ? { id, name } : null;
};

/// Check each distinct template once, including matches other than the group anchor.
export async function resolveCommandHistory<T extends AuditRow>(rows: T[]): Promise<T[]> {
  const mine = rows.filter((row) => ours(row.action));
  if (!mine.length) return rows;
  const commandIds = mine.flatMap(({ detail }) => {
    const id = ((detail ?? {}) as Detail).commandId;
    return typeof id === 'string' ? [id] : [];
  });
  const runIds = mine.flatMap((row) => (row.action === RUN && row.target ? [row.target] : []));
  const [commands, targets] = await Promise.all([
    commandIds.length
      ? db
          .select({
            id: unitCommand.id,
            state: unitCommand.state,
            error: unitCommand.error,
            template: {
              id: sql<string>`coalesce(${commandTemplateTarget.matched}->>'id',${commandTemplateRun.templateId})`,
              name: commandTemplateRun.templateName,
            },
          })
          .from(unitCommand)
          .leftJoin(
            commandTemplateTarget,
            eq(commandTemplateTarget.id, unitCommand.templateTargetId),
          )
          .leftJoin(commandTemplateRun, eq(commandTemplateRun.id, commandTemplateTarget.runId))
          .where(inArray(unitCommand.id, commandIds))
      : [],
    runIds.length
      ? db
          .select({
            runId: commandTemplateTarget.runId,
            unitId: commandTemplateTarget.unitId,
            unitName: commandTemplateTarget.unitName,
            state: unitCommand.state,
            error: unitCommand.error,
            refusal: commandTemplateTarget.refusal,
            matched: commandTemplateTarget.matched,
          })
          .from(commandTemplateTarget)
          .leftJoin(unitCommand, eq(unitCommand.templateTargetId, commandTemplateTarget.id))
          .where(inArray(commandTemplateTarget.runId, runIds))
          .orderBy(commandTemplateTarget.unitName, commandTemplateTarget.unitId)
      : [],
  ]);
  const byId = new Map(commands.map((one) => [one.id, one]));
  const commandOf = (row: AuditRow) => byId.get(String(((row.detail ?? {}) as Detail).commandId));
  const named = mine.map((row) => written(row) ?? commandOf(row)?.template ?? null);
  const templateIds = [
    ...new Set([
      ...named.flatMap((one) => one?.id ?? []),
      ...targets.flatMap((one) => one.matched?.id ?? []),
    ]),
  ];
  const live = new Set(
    (templateIds.length
      ? await db
          .select({ id: commandTemplate.id })
          .from(commandTemplate)
          .where(inArray(commandTemplate.id, templateIds))
      : []
    ).map((one) => one.id),
  );

  const resolved = new Map(
    mine.map((row, i): [AuditRow, T] => {
      const template = named[i];
      const command = commandOf(row);
      // Names, errors and refusals come from the command tables, which keep what was typed.
      const sent: CommandAudit = scrub({
        template: template
          ? { id: live.has(template.id) ? template.id : null, name: template.name }
          : null,
        targets:
          row.action === RUN
            ? targets
                .filter((one) => one.runId === row.target)
                .map(({ runId: _, matched, ...one }) => ({
                  ...one,
                  ...(matched ? { matched, matchedLive: live.has(matched.id) } : {}),
                }))
            : row.action !== WRITE && row.target
              ? [
                  {
                    unitId: row.target,
                    unitName: null,
                    state: command?.state ?? null,
                    error: command?.error ?? null,
                    refusal: null,
                  },
                ]
              : [],
      });
      // The run's own snapshot of its targets says the same as of the moment it was sent.
      const { targets: _, ...detail } = (row.detail ?? {}) as Detail;
      return [row, { ...row, detail: { ...detail, sent } }];
    }),
  );
  return rows.map((row) => resolved.get(row) ?? row);
}
