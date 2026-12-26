// A database migrated up to the migration before a template covers several models: templates, runs
// and a trashed template each keep exactly their one model, and the trashed one can be restored.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { expect, it } from 'vitest';

const folder = fileURLToPath(new URL('../../drizzle', import.meta.url));
const PREVIOUS = 72;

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

it('turns the one model of every template, run and trashed template into a list of it', async () => {
  const client = new PGlite();
  const db = drizzle(client);
  try {
    await migrate(db, { migrationsFolder: upTo(PREVIOUS) });
    await client.exec(`
      insert into organization (id, name) values ('m-a', 'A'), ('m-b', 'B');
      insert into command_template (org_id, id, name, profile, command, protocol) values
        ('m-a', 't-a', 'Restart', 'FMB920', 'reboot', 'teltonika'),
        ('m-b', 't-b', 'Restart', 'A "quoted", model', 'reboot', 'teltonika'),
        ('m-b', 't-gone', 'Dropped', 'JC450', 'reboot', 'jt808');
      insert into command_template_run
        (org_id, id, template_id, template_revision, template_name, profile, unit_ids, command, protocol, properties)
        values ('m-b', 'r-b', 't-b', 1, 'Restart', 'A "quoted", model', '["u"]', 'reboot', 'teltonika', '{}');
      insert into trash (org_id, id, kind, record_id, label, purge_after, rows)
        select org_id, 'trash-gone', 'command_template', id, name, now(),
               jsonb_build_object('command_template', jsonb_build_array(to_jsonb(t)))
        from command_template t where id = 't-gone';
      delete from command_template where id = 't-gone';
      insert into trash (org_id, id, kind, record_id, label, purge_after, rows)
        values ('m-a', 'trash-other', 'driver', 'd', 'Driver', now(), '{"driver": [{"id": "d", "profile": "kept"}]}');
    `);

    await migrate(db, { migrationsFolder: folder });

    // As restoreFromTrash puts a record back.
    await client.exec(`
      insert into command_template
        select r.* from trash, jsonb_populate_record(null::command_template, rows->'command_template'->0) r
        where trash.id = 'trash-gone'`);
    const rows = async (query: string) => (await client.query(query)).rows;
    expect(await rows('select id, name, profiles from command_template order by id')).toEqual([
      { id: 't-a', name: 'Restart', profiles: ['FMB920'] },
      { id: 't-b', name: 'Restart', profiles: ['A "quoted", model'] },
      { id: 't-gone', name: 'Dropped', profiles: ['JC450'] },
    ]);
    expect(await rows('select id, unit_ids, profiles from command_template_run')).toEqual([
      { id: 'r-b', unit_ids: ['u'], profiles: ['A "quoted", model'] },
    ]);
    expect(await rows(`select rows from trash where id = 'trash-other'`)).toEqual([
      { rows: { driver: [{ id: 'd', profile: 'kept' }] } },
    ]);
  } finally {
    await client.close();
  }
}, 60_000);
