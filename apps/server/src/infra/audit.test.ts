// Credentials someone pasted into a name, a client label or a target reach the audit page: the row
// keeps the deed and hides the secret, wherever in the deed it sat.
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { audit } = await import('../db/schema.js');
const { writeAudit, writeView } = await import('./audit.js');

const KEY = 'fsk_9d3f8a2b7c41e60d59f3a8b2c7d14e05';

it('stores no credential in the actor, target or detail of a deed', async () => {
  await writeAudit({
    actorName: `App ${KEY}`,
    actorKind: 'agent',
    action: 'audit.test.deed',
    target: KEY,
    detail: { client: `x ${KEY}`, rows: [{ note: KEY }] },
  });
  const rows = await db.select().from(audit).where(eq(audit.action, 'audit.test.deed'));
  const row = rows[0];
  expect(row?.actorName).toBe('App fsk_…');
  expect(row?.target).toBe('fsk_…');
  expect(JSON.stringify(row?.detail)).not.toContain(KEY);
  expect(row?.detail).toMatchObject({ client: 'x fsk_…', rows: [{ note: 'fsk_…' }] });
});

it('writes a view once when the same redacted target and actor are looked at again', async () => {
  const deed = {
    actorName: `App ${KEY}`,
    actorKind: 'agent' as const,
    action: 'audit.test.view',
    target: KEY,
  };
  await writeView(deed);
  await writeView(deed);
  const rows = await db.select().from(audit).where(eq(audit.action, 'audit.test.view'));
  expect(rows).toHaveLength(1);
  expect(rows[0]?.target).toBe('fsk_…');
});
