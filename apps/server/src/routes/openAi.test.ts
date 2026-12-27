import { ROUTES } from '@routly/contract';
import { expect, it } from 'vitest';

const { readOpenAiChallenge, readSettings, listAudit } = await import(
  '../domain/settings/index.js'
);
const ports = await import('../ports/index.js');
const { db } = await import('../db/client.js');
const { user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { buildApp } = await import('../app.js');

const app = buildApp(ports.deps());
const PASSWORD = 'correct horse battery staple';
const path = '/.well-known/openai-apps-challenge';
await db.insert(user).values({
  id: 'u-openai-owner',
  email: 'u-openai-owner@example.com',
  name: 'Owner',
  role: 'owner',
  passwordHash: await hashPassword(PASSWORD),
});
const signedIn = await app.request('/v1/auth/sign-in', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'u-openai-owner@example.com', password: PASSWORD }),
});
const cookie = (signedIn.headers.get('set-cookie') ?? '').split(';')[0];
const put = (openAiChallenge: string) =>
  app.request('/v1/settings', {
    method: 'PUT',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ openAiChallenge }),
  });

it('is public in the route table, and stays empty by default', async () => {
  const route = ROUTES.find((row) => row.path === path);
  expect(route).toMatchObject({ method: 'get', action: null, kind: 'file' });
  expect(route?.answers[200]).toBeDefined();
  expect(route?.answers[404]).toBeDefined();
  const res = await app.request(path);
  expect(res.status).toBe(404);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(await res.json()).toEqual({ error: 'no OpenAI verification challenge is configured' });
});

it('publishes only a saved token as text, then stops when that setting is cleared', async () => {
  const saved = await put('openai.verify.abc_123-XYZ');
  expect(saved.status, await saved.text()).toBe(200);
  const res = await app.request(path);
  expect(await res.text()).toBe('openai.verify.abc_123-XYZ');
  expect(res.headers.get('content-type')).toMatch(/^text\/plain/);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(await readSettings()).toMatchObject({ openAiChallenge: 'openai.verify.abc_123-XYZ' });
  expect(await readOpenAiChallenge()).toBe('openai.verify.abc_123-XYZ');
  const installed = ports.deps();
  ports.install({ ...installed, org: undefined });
  try {
    expect(await readOpenAiChallenge()).toBeUndefined();
    expect((await app.request(path)).status).toBe(404);
  } finally {
    ports.install(installed);
  }
  expect((await put('')).status).toBe(200);
  expect((await app.request(path)).status).toBe(404);
});

it('validates edits through the settings route in the mounted app', async () => {
  expect((await put('openai has spaces')).status).toBe(400);
  expect((await put('x'.repeat(513))).status).toBe(400);
  expect(await readOpenAiChallenge()).toBe('');
  const filter = { action: 'settings.write', q: '', page: 1, pageSize: 100 } as const;
  const before = await listAudit(filter, 'UTC');
  expect((await put('openai.verify.domain-owned')).status).toBe(200);
  expect((await put('')).status).toBe(200);
  const log = await listAudit(filter, 'UTC');
  const earlier = new Set(before.rows.map((row) => row.id));
  const added = log.rows.filter((row) => !earlier.has(row.id));
  expect(log.total - before.total).toBe(2);
  expect(added).toHaveLength(2);
  for (const row of added)
    expect((row.detail as { fields?: string[] }).fields).toEqual(['openAiChallenge']);
  for (const row of log.rows) {
    expect(JSON.stringify(row.detail)).not.toContain('domain-owned');
    expect(JSON.stringify(row.detail)).not.toContain('abc_123-XYZ');
  }
});
