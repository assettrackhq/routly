import { sql } from 'drizzle-orm';

/// A table by its name, `schema.table` or a table of public. The schema is always written: the type
/// cast of a restore would read `interval` as Postgres's own type, not the table.
export const tableOf = (name: string) => {
  const [schema, table] = name.includes('.') ? name.split('.', 2) : ['public', name];
  return sql`${sql.identifier(schema as string)}.${sql.identifier(table as string)}`;
};

/// The row is the organisation's, for a table aliased `t` that may or may not carry `org_id`.
export const mine = (org: string) => sql`coalesce(to_jsonb(t)->>'org_id', ${org}) = ${org}`;
