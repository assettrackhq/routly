// Positions, sensor changes and queued batches past the install's retention days.
import type { IngestBatch } from '@routly/contract';
import { and, eq, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { deleteInBites } from '../../db/bites.js';
import { db } from '../../db/client.js';
import { acrossOrgs, currentOrg } from '../../db/org.js';
import { batchQueue, organization, sensorChange, telemetry } from '../../db/schema.js';
import { dropFiles, keepFileDrops } from './fileDrops.js';

export async function dropPositionsBefore(cut: Date): Promise<number> {
  // By ctid: the bite is found through the BRIN on `at`, and joining it back on (ident, at) left
  // the planner a hash join over every row of telemetry, once per bite.
  // Connectivity reads the last message before a silence to find its end. Keep only the newest
  // message before the cut, as below for a sensor's last change, so a longer outage still has it.
  const positions = await deleteInBites(
    (bite) => sql`
      delete from ${telemetry}
      where ctid = any(array(
        select t.ctid from ${telemetry} t
        where t.at < ${cut}
          and t.at < (
            select max(kept.at) from ${telemetry} kept
            where kept.ident = t.ident and kept.at < ${cut}
          )
        limit ${bite}
      ))`,
  );
  // Replay needs the last row before the cut, even a restoration to null. Only a later genuine
  // report can replace a genuine report: lastCarried and captured alarms need its value and time.
  // OFFSET 0 keeps the successor check an (ident, key, at) probe, not a join over the history.
  await deleteInBites(
    (bite) => sql`
      delete from ${sensorChange}
      where ctid = any(array(
        select c.ctid from ${sensorChange} c
        where c.at < ${cut} and exists (
          select from ${sensorChange} newer
          where newer.ident = c.ident and newer.key = c.key and newer.org_id = c.org_id
            and newer.at > c.at and newer.at < ${cut}
            and (not c.reported or newer.reported)
          offset 0
        )
        limit ${bite}
      ))`,
  );
  return positions;
}

/**
 * Deletes the batches set aside before `cut` and those received before it that wait for the restore
 * of a deleted organisation, with the files of their clips, and says how many.
 */
export async function dropSetAside(cut: Date): Promise<number> {
  const bite = limits.retention.batch;
  let dropped = 0;
  for (;;) {
    const rows = await db.transaction(async (tx) => {
      /// Held until the batches are gone: a restore waits for them, or has committed and keeps them.
      const [deleted] = await acrossOrgs(() =>
        tx
          .select({ id: organization.id })
          .from(organization)
          .where(and(eq(organization.id, currentOrg()), isNotNull(organization.deletedAt)))
          .for('share'),
      );
      const past = or(
        lt(batchQueue.failedAt, cut),
        deleted && and(eq(batchQueue.orgId, deleted.id), lt(batchQueue.receivedAt, cut)),
      );
      const removed = await tx
        .delete(batchQueue)
        .where(
          inArray(
            batchQueue.seq,
            tx.select({ seq: batchQueue.seq }).from(batchQueue).where(past).limit(bite),
          ),
        )
        .returning({ media: sql<IngestBatch['media'] | null>`${batchQueue.batch} -> 'media'` });
      await keepFileDrops(
        removed.flatMap((row) => (row.media ?? []).map((clip) => clip.storageKey)),
      );
      return removed;
    });
    const keys = rows.flatMap((row) => (row.media ?? []).map((clip) => clip.storageKey));
    await dropFiles(keys);
    dropped += rows.length;
    if (rows.length < bite) return dropped;
  }
}
