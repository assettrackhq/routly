// Runs a stopped server left half queued: a command that lost only its link is linked, a unit never
// reached is refused, and what was settled, or can no longer be known, stays as it was.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { expect, it } from 'vitest';

const folder = join(import.meta.dirname, '../../drizzle');

function before(): string {
  const dir = mkdtempSync(join(tmpdir(), 'routly-cut-short-'));
  cpSync(folder, dir, { recursive: true });
  const file = join(dir, 'meta/_journal.json');
  const journal = JSON.parse(readFileSync(file, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((one) => one.idx < 78);
  writeFileSync(file, JSON.stringify(journal));
  return dir;
}

it('settles every target a stopped server left open, in each organisation', async () => {
  const client = new PGlite();
  try {
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: before() });
    await client.exec(`
      insert into organization (id, name) values ('c-a', 'A'), ('c-b', 'B');
      insert into vehicle (org_id, id, ident, name)
        select 'c-' || o, o || '-' || u, o || '-' || u, u
        from unnest(array['a', 'b']) o, unnest(array['linked', 'unlinked', 'missed', 'refused']) u;
      insert into command_template_run
        (org_id, id, template_id, template_revision, template_name, profiles, unit_ids, command, protocol, properties)
        select 'c-' || o, o, 't', 1, 'T', '["FMB920"]', '[]', 'reboot', 'teltonika', '{}'
        from unnest(array['a', 'b']) o;
      insert into unit_command (org_id, id, vehicle_id, name, state, template_target_id)
        select 'c-' || o, 'cmd-' || o || '-' || u, o || '-' || u, 'reboot', 'queued', o || '-' || u
        from unnest(array['a', 'b']) o, unnest(array['linked', 'unlinked']) u;
      insert into command_template_target
        (org_id, id, run_id, unit_id, unit_name, compatible, refusal, command_id)
        select 'c-' || o, o || '-' || u, o, o || '-' || u, u, u <> 'refused',
          case u when 'refused' then 'Another model.' end,
          case u when 'linked' then 'cmd-' || o || '-linked' end
        from unnest(array['a', 'b']) o,
          unnest(array['linked', 'unlinked', 'missed', 'refused', 'deleted-unit']) u;
    `);
    await migrate(db, { migrationsFolder: folder });
    const { rows } = await client.query(
      'select id, compatible, command_id, refusal from command_template_target order by id',
    );
    expect(rows).toEqual(
      ['a', 'b'].flatMap((org) => [
        { id: `${org}-deleted-unit`, compatible: true, command_id: null, refusal: null },
        { id: `${org}-linked`, compatible: true, command_id: `cmd-${org}-linked`, refusal: null },
        {
          id: `${org}-missed`,
          compatible: false,
          command_id: null,
          refusal:
            "The send was cut short before this unit's command was queued. No command was sent.",
        },
        { id: `${org}-refused`, compatible: false, command_id: null, refusal: 'Another model.' },
        {
          id: `${org}-unlinked`,
          compatible: true,
          command_id: `cmd-${org}-unlinked`,
          refusal: null,
        },
      ]),
    );
    expect((await client.query('select id from unit_command')).rows).toHaveLength(4);
  } finally {
    await client.close();
  }
}, 60_000);
