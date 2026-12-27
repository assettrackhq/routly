// The read-only half of group confirmation batches command histories and complete open queues.
import type { Role, UnitCommand, UnitCommandBody, UnitCommands } from '@routly/contract';
import { getTableColumns, inArray, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { type UnitCommandRow, unitCommand } from '../../db/schema.js';
import { awaitingRemovals, commandAnswer, withTemplates } from './queue.js';

export type CommandQueuePreview = {
  rows: Omit<UnitCommands, 'page' | 'pageSize'>;
  removals: UnitCommand[];
  open: UnitCommandRow[];
};

export async function previewCommandRemovals(
  vehicleId: string,
  body: UnitCommandBody,
  role?: Role,
): Promise<UnitCommand[]> {
  return (await previewCommandQueues([vehicleId], body, role)).get(vehicleId)?.removals ?? [];
}

/** One fixed set of reads for all group members, with the same one-row history and waiting list. */
export async function previewCommandQueues(
  ids: string[],
  body: UnitCommandBody,
  role?: Role,
): Promise<Map<string, CommandQueuePreview>> {
  if (ids.length === 0) return new Map();
  const ranked = db
    .select({
      ...getTableColumns(unitCommand),
      first:
        sql<number>`row_number() over (partition by ${unitCommand.vehicleId} order by ${sql.raw("case when state = 'queued' then 0 else 1 end")}, ${unitCommand.createdAt} desc, ${unitCommand.id} desc)`
          .mapWith(Number)
          .as('first'),
      queuedAt:
        sql<number>`row_number() over (partition by ${unitCommand.vehicleId} order by ${sql.raw("case when state = 'queued' then 0 else 1 end")}, ${unitCommand.createdAt}, ${unitCommand.id})`
          .mapWith(Number)
          .as('queuedAt'),
      total: sql<number>`count(*) over (partition by ${unitCommand.vehicleId})`
        .mapWith(Number)
        .as('total'),
    })
    .from(unitCommand)
    .where(inArray(unitCommand.vehicleId, ids))
    .as('ranked');
  const found = await db
    .select()
    .from(ranked)
    .where(sql`(${ranked.first} = 1 or ${ranked.state} in ('queued', 'sent'))`)
    .orderBy(ranked.vehicleId, ranked.queuedAt);
  const decorated = await withTemplates(found.map(({ first, queuedAt, total, ...row }) => row));
  const templates = new Map(decorated.map((row) => [row.id, row]));
  const answer = (row: UnitCommandRow) => commandAnswer(templates.get(row.id)!, role);
  const out = new Map<string, CommandQueuePreview>(
    ids.map((id) => [
      id,
      {
        rows: { commands: [], waiting: [], waitingLimit: limits.commands.waiting, total: 0 },
        removals: [],
        open: [],
      },
    ]),
  );
  for (const row of found) {
    const entry = out.get(row.vehicleId)!;
    if (row.first === 1) {
      entry.rows.commands.push(answer(row));
      entry.rows.total = row.total;
    }
    // An old queue may exceed its new configured limit; it is never truncated from an answer.
    if (row.state === 'queued') entry.rows.waiting.push(answer(row));
  }
  for (const id of ids) {
    const entry = out.get(id)!;
    entry.open = found
      .filter((row) => row.vehicleId === id && (row.state === 'queued' || row.state === 'sent'))
      .map(({ first, queuedAt, total, ...row }) => row);
    entry.removals = awaitingRemovals(entry.open, body).map(answer);
  }
  return out;
}
