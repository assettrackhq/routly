import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { deps } from '../ports/index.js';
import { db, rowsOf } from './client.js';
import { acrossOrgs, currentOrg } from './org.js';

it.skipIf(deps().database.singleConnection)(
  'the sensor backfill avoids probing every change for every later report',
  async () => {
    const migration = readFileSync(
      new URL('../../drizzle/0069_youthful_landau.sql', import.meta.url),
      'utf8',
    );
    const org = currentOrg();
    const ident = 'backfill';
    await db.execute(sql`
      insert into telemetry(org_id, ident, at)
      select ${org}, ${ident}, to_timestamp(i) from generate_series(1, 1000) i
    `);
    await db.execute(sql`
      insert into sensor_change(org_id, ident, at, key, value)
      select ${org}, ${ident}, to_timestamp(i), 'speed', to_jsonb(i)
      from generate_series(1, 1000, 2) i
    `);
    await acrossOrgs(() =>
      db.transaction(async () => {
        // Count index probes. A hash or merge join can revisit every pair in memory
        // while the table statistics report just one scan.
        await db.execute(sql`set local enable_hashjoin = off`);
        await db.execute(sql`set local enable_mergejoin = off`);
        for (const statement of migration.split('--> statement-breakpoint')) {
          await db.execute(sql.raw(statement));
        }
        const [stats] = await rowsOf<{ reads: number; writes: number }>(sql`
          select (seq_tup_read + idx_tup_fetch)::int as reads, n_tup_ins::int as writes
          from pg_stat_xact_user_tables where relid = 'sensor_change'::regclass
        `);
        expect(stats!.writes).toBe(500);
        // The anti-join probed the history for a quarter million candidate pairs.
        expect(stats!.reads).toBeLessThan(10000);
      }),
    );
  },
);
