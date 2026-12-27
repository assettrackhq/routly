import { sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { db, rowsOf } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { trash } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { mine, tableOf } from './tables.js';
import { type TrashItem, type TrashRows, toItem, trashKind } from './trash.js';

type Actor = { id: string | null; name: string };
type Check = (row: Record<string, unknown>) => void;

export async function putInTrash(
  kind: string,
  id: string,
  by: Actor,
  check?: Check,
): Promise<TrashItem | null> {
  return (await putManyInTrash(kind, [id], by, check))[0] ?? null;
}

/** One transaction for a story, one independently restorable snapshot per file. */
export async function putManyInTrash(
  kind: string,
  ids: string[],
  by: Actor,
  check?: Check,
): Promise<TrashItem[]> {
  const spec = trashKind(kind);
  if (!spec) throw new Error(`unknown trash kind ${kind}`);
  if (!ids.length) return [];
  return db.transaction(async (tx) => {
    const org = currentOrg();
    // A snapshot binds ten parameters. Use the existing statement cap so a long recording
    // stays within PostgreSQL's bind limit. Sort before slicing to lock overlapping sets in order.
    const ordered = [...new Set(ids)].sort();
    const size = limits.ingest.rowsPerInsert;
    const items: TrashItem[] = [];
    for (let start = 0; start < ordered.length; start += size) {
      const batch = ordered.slice(start, start + size);
      const roots = await rowsOf<{ id: string; row: Record<string, unknown> }>(sql`
      select t.id, to_jsonb(t) as row from ${tableOf(spec.table)} t
      where t.id in ${batch} and ${mine(org)} order by t.id for update`);
      if (!roots.length) continue;
      const snapshots = new Map<string, TrashRows>();
      for (const { id, row } of roots) {
        check?.(row);
        snapshots.set(id, { [spec.table]: [row] });
      }
      const locked = [...snapshots.keys()];
      for (const child of spec.children ?? []) {
        const column = sql.identifier(child.column);
        const found = await rowsOf<{ parent: string; row: Record<string, unknown> }>(sql`
        select t.${column} as parent, to_jsonb(t) as row from ${tableOf(child.table)} t
        where t.${column} in ${locked} and ${mine(org)}`);
        for (const rows of snapshots.values()) rows[child.table] = [];
        for (const { parent, row } of found) snapshots.get(parent)![child.table]!.push(row);
      }
      for (const link of spec.links ?? []) {
        const column = sql.identifier(link.column);
        const found = await rowsOf<{ parent: string; id: string }>(sql`
        select t.${column} as parent, t.id from ${tableOf(link.table)} t
        where t.${column} in ${locked} and ${mine(org)}`);
        const key = `link:${link.table}.${link.column}`;
        for (const { parent, id } of found) {
          const rows = snapshots.get(parent)!;
          rows[key] ??= [];
          rows[key].push({ id });
        }
      }
      const now = new Date();
      const purgeAfter = new Date(now.getTime() + limits.trash.days * DAY_MS);
      const records = roots.map(({ id, row }) => ({
        id: newId(),
        kind,
        recordId: id,
        orgId: org,
        label: spec.label(row),
        rows: snapshots.get(id)!,
        deletedBy: by.id,
        deletedByName: by.name,
        deletedAt: now,
        purgeAfter,
      }));
      await tx.insert(trash).values(records);
      items.push(...records.map(toItem));
      for (const child of [...(spec.children ?? [])].reverse()) {
        await tx.execute(
          sql`delete from ${tableOf(child.table)} t where t.${sql.identifier(child.column)} in ${locked} and ${mine(org)}`,
        );
      }
      await tx.execute(
        sql`delete from ${tableOf(spec.table)} t where t.id in ${locked} and ${mine(org)}`,
      );
    }
    return items;
  });
}
