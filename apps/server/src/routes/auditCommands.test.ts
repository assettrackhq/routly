// A command's audit row carries its current state, resolved from the command table on every read.
import { expect, it } from 'vitest';

delete process.env.FS_GATEWAY_URL;
const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { unitCommand, user, vehicle } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
await db.insert(user).values({
  id: 'u-audit-command',
  email: 'u-audit-command@example.com',
  name: 'Owner',
  role: 'owner',
  passwordHash: await hashPassword(PASSWORD),
});
await db.insert(vehicle).values({
  id: 'trk-audit',
  ident: '356307042441013',
  name: 'Truck',
  connected: false,
});

const app = buildApp(deps());
const signed = await app.request('/v1/auth/sign-in', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'u-audit-command@example.com', password: PASSWORD }),
});
const cookie = (signed.headers.get('set-cookie') ?? '').split(';')[0] as string;

type Entry = { id: string; target: string | null; detail: string | null };
const latest = async (): Promise<Entry> => {
  const res = await app.request('/v1/audit?action=unit.command', { headers: { cookie } });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { entries: Entry[] };
  const entry = body.entries.find((one) => one.target === 'trk-audit');
  expect(entry).toBeDefined();
  return entry as Entry;
};
const stateOf = async (id: string) =>
  (await db.select().from(unitCommand).where(eq(unitCommand.id, id)))[0]?.state;
const auditedState = (entry: Entry): string | null => {
  const detail = JSON.parse(entry.detail ?? '{}') as {
    sent?: { targets?: Array<{ state: string | null }> };
  };
  return detail.sent?.targets?.[0]?.state ?? null;
};

it("reads a command's current state into its audit row, also after it changes", async () => {
  const sent = await app.request('/v1/vehicles/trk-audit/commands', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: 'reboot' }),
  });
  expect(sent.status).toBe(201);
  const made = (await sent.json()) as { id: string; state: string };
  expect(made.state).toBe('queued');

  const queued = await latest();
  expect(auditedState(queued)).toBe(await stateOf(made.id));

  await db.update(unitCommand).set({ state: 'answered' }).where(eq(unitCommand.id, made.id));
  expect(await stateOf(made.id)).toBe('answered');
  const answered = await latest();
  expect(auditedState(answered)).toBe('answered');
  expect(auditedState(answered)).toBe(await stateOf(made.id));
});
