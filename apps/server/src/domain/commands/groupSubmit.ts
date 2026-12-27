// All confirmed per-target displacements share one lock transaction: a stale confirmation cannot
// expose a second target's queue or audit after the first target lost the one it confirmed.
import type { DeviceProtocol, UnitCommandBody, UnitCommandSendBody } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { commandTemplateTarget, vehicle } from '../../db/schema.js';
import { lockKey } from '../core/index.js';
import { confirmCommandRemovals, enqueueCommand, QueueConflictError } from './queue.js';
import { compatibility } from './templateRuns.js';
import type { Actor } from './templates.js';

type Target = { id: string; unitId: string; compatible: boolean };
type Job = {
  targets: Target[];
  template: { command: UnitCommandBody['name']; protocol: DeviceProtocol; profiles: string[] };
  body: UnitCommandSendBody;
  removals: Record<string, string[]>;
  actor: Actor;
};

/** Runs inside its caller's snapshot transaction: a queue conflict rolls that snapshot back too. */
export async function enqueueTemplateGroup({ targets, template, body, removals, actor }: Job) {
  // All group sends acquire their locks in fleet order, regardless of the caller's selection.
  for (const row of targets.filter((one) => one.compatible))
    await lockKey(`commands:${row.unitId}`);
  // Diagnostic reads finish before delivery: no stale later target can expose an earlier enqueue.
  for (const row of targets.filter((one) => one.compatible)) {
    const expectedRemovals = removals[row.unitId];
    if (!Array.isArray(expectedRemovals)) throw new QueueConflictError();
    await confirmCommandRemovals(row.unitId, { ...body, expectedRemovals }, true);
  }
  for (const row of targets.filter((one) => one.compatible)) {
    const [unit] = await db.select().from(vehicle).where(eq(vehicle.id, row.unitId));
    const refusal = unit
      ? compatibility(unit, template.command, template.protocol, template.profiles)
      : 'The target disappeared before its command was queued. No command was sent.';
    if (refusal) {
      await db
        .update(commandTemplateTarget)
        .set({ compatible: false, refusal })
        .where(eq(commandTemplateTarget.id, row.id));
      continue;
    }
    const expectedRemovals = removals[row.unitId];
    if (!Array.isArray(expectedRemovals)) throw new QueueConflictError();
    // Sends share this transaction's per-unit locks; the queue checks the named list again.
    const sent = await enqueueCommand(
      row.unitId,
      { ...body, expectedRemovals },
      actor,
      undefined,
      row.id,
      true,
    );
    if (sent)
      await db
        .update(commandTemplateTarget)
        .set({ commandId: sent.id })
        .where(eq(commandTemplateTarget.id, row.id));
    else throw new QueueConflictError();
  }
}
