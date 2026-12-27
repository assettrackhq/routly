import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { db, rowsOf } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { deps } from '../../ports/index.js';
import { lastNamedCarried } from './capturedInputs.js';

// Transaction counters isolate the query from other connections and avoid timing thresholds.
async function reads() {
  const [stats] = await rowsOf<{ n: number }>(sql`
    select (seq_tup_read + idx_tup_fetch)::int as n
    from pg_stat_xact_user_tables where relid = 'telemetry'::regclass
  `);
  return stats!.n;
}

it.skipIf(deps().database.singleConnection)(
  'a recent ignition value avoids reading the entire telemetry history',
  async () => {
    const ident = 'carried-cost';
    await db.execute(sql`
      insert into telemetry(org_id, ident, at, acc)
      select ${currentOrg()}, ${ident}, to_timestamp(i), true from generate_series(1, 10000) i
    `);
    await db.transaction(async () => {
      const before = await reads();
      const key = 'engine.ignition.status';
      const result = await lastNamedCarried(ident, [key], new Date(11000000));
      expect(result.get(key)).toBe(true);
      // Allow different index plans but reject work proportional to the 10,000 retained rows.
      expect((await reads()) - before).toBeLessThan(100);
    });
  },
);
