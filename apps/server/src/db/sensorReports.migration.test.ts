// Migration 0069 preserves keyed reports as changes at the report's own time, with the value in
// force just before it, and keeps organisations with the same unit ident apart.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { expect, it } from 'vitest';

const folder = fileURLToPath(new URL('../../drizzle', import.meta.url));

/// A copy of the migrations folder that stops after the migration with index `last`.
function upTo(last: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'routly-migrations-'));
  mkdirSync(join(dir, 'meta'));
  const journal = JSON.parse(readFileSync(join(folder, 'meta/_journal.json'), 'utf8')) as {
    entries: { idx: number; tag: string }[];
  };
  journal.entries = journal.entries.filter((e) => e.idx <= last);
  for (const e of journal.entries) cpSync(join(folder, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

it('preserves keyed reports at their own time and keeps organisations apart', async () => {
  const client = new PGlite();
  const db = drizzle(client);
  try {
    await migrate(db, { migrationsFolder: upTo(68) });
    await client.exec(`
      insert into organization (id, name) values ('org-a', 'A'), ('org-b', 'B');
      insert into param_keys (org_id, ident, digest, keys) values
        ('org-a', 'unit', 'named', array['din.1']),
        ('org-a', 'unit', 'without', array['other']),
        ('org-b', 'unit', 'named', array['din.1']);
      insert into telemetry (org_id, ident, at, keys_id)
        select 'org-a', 'unit', timestamptz '2026-05-04 08:10:00+00', id
        from param_keys where org_id = 'org-a' and digest = 'named';
      insert into telemetry (org_id, ident, at, keys_id)
        select 'org-a', 'unit', timestamptz '2026-05-04 08:15:00+00', id
        from param_keys where org_id = 'org-a' and digest = 'without';
      insert into telemetry (org_id, ident, at, keys_id)
        select 'org-a', 'unit', timestamptz '2026-05-04 08:20:00+00', id
        from param_keys where org_id = 'org-a' and digest = 'named';
      insert into telemetry (org_id, ident, at) values
        ('org-a', 'unit', timestamptz '2026-05-04 08:25:00+00');
      insert into telemetry (org_id, ident, at, keys_id)
        select 'org-a', 'unit', timestamptz '2026-05-04 07:50:00+00', id
        from param_keys where org_id = 'org-a' and digest = 'named';
      insert into telemetry (org_id, ident, at, keys_id)
        select 'org-b', 'unit', timestamptz '2026-05-04 08:10:00+00', id
        from param_keys where org_id = 'org-b' and digest = 'named';
      insert into sensor_change (org_id, ident, key, at, value, reported) values
        ('org-a', 'unit', 'din.1', timestamptz '2026-05-04 08:00:00+00', 'false', false),
        ('org-a', 'unit', 'din.1', timestamptz '2026-05-04 08:20:00+00', 'true', false),
        ('org-a', 'unit', 'din.2', timestamptz '2026-05-04 08:00:00+00', '1', false),
        ('org-b', 'unit', 'din.1', timestamptz '2026-05-04 08:00:00+00', '"b-old"', false);
    `);

    const file = readFileSync(join(folder, '0069_youthful_landau.sql'), 'utf8');
    const statements = file.split('--> statement-breakpoint');
    await db.transaction(async (tx) => {
      for (const statement of statements) await tx.execute(sql.raw(statement));
    });

    const rows = await client.query<{
      org: string;
      at: string;
      key: string;
      value: unknown;
      reported: boolean;
    }>(
      `select org_id as org, to_char(at at time zone 'UTC', 'HH24:MI') as at, key, value, reported
       from sensor_change order by org_id, at, key`,
    );
    expect(rows.rows).toEqual([
      { org: 'org-a', at: '08:00', key: 'din.1', value: false, reported: false },
      { org: 'org-a', at: '08:00', key: 'din.2', value: 1, reported: false },
      { org: 'org-a', at: '08:10', key: 'din.1', value: false, reported: true },
      { org: 'org-a', at: '08:20', key: 'din.1', value: true, reported: false },
      { org: 'org-a', at: '08:25', key: 'din.1', value: true, reported: true },
      { org: 'org-a', at: '08:25', key: 'din.2', value: 1, reported: true },
      { org: 'org-b', at: '08:00', key: 'din.1', value: 'b-old', reported: false },
      { org: 'org-b', at: '08:10', key: 'din.1', value: 'b-old', reported: true },
    ]);
  } finally {
    await client.close();
  }
}, 60_000);
