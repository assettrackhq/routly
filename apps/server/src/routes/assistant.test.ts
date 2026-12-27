// Every identity, account and provider result here is an in-process fixture; no external request.
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { ORG } from '../db/schema.js';
import * as ports from '../ports/index.js';
import { failureStatus } from './assistant.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { hashPassword } = await import('../auth/password.js');
const { user, audit } = await import('../db/schema.js');
const password = 'in-process assistant fixture';
await db.insert(user).values({
  id: 'assistant-owner',
  email: 'assistant-owner@example.com',
  name: 'Owner',
  role: 'owner',
  passwordHash: await hashPassword(password),
});
const app = buildApp(ports.deps());
async function signIn() {
  const response = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'assistant-owner@example.com', password }),
  });
  return response.headers.get('set-cookie') ?? '';
}
const cookie = await signIn();
async function ask(body: unknown, as = cookie) {
  return app.request('/v1/ask-panel/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: as },
    body: JSON.stringify(body),
  });
}
await app.request('/v1/settings', {
  method: 'PUT',
  headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify({ assistantEnabled: true }),
});

it('defaults to not connected, never inventing an account or a tool answer', async () => {
  const response = await ask({ question: 'Which units are moving?', confirmed: true });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: 'NOT_CONNECTED' });
});

it('requires a person, confirmation and a real guarded read', async () => {
  expect(failureStatus('TOO_BIG')).toBe(400);
  expect(failureStatus('ROUND_LIMIT')).toBe(400);
  expect((await ask({ question: 'Q', confirmed: true }, '')).status).toBe(401);
  expect((await ask({ question: 'Q', confirmed: false })).status).toBe(400);
  expect((await ask({ question: 'x'.repeat(4001), confirmed: true })).status).toBe(400);
  const named = (await db.select().from(user).where(eq(user.id, 'assistant-owner')))[0]!;
  const edition = new Hono<Vars>()
    .use('/v1/*', async (c, next) => {
      c.set('session', { user: named, org: ORG });
      c.set('actingFor', { name: 'Support', until: new Date().toISOString(), readOnly: true });
      await next();
    })
    .route('/', app);
  const support = await edition.request('/v1/ask-panel/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'Q', confirmed: true }),
  });
  expect(support.status).toBe(403);
  const provider = await import('../domain/assistant/provider.js');
  let round = 0;
  const factory = provider.createChatGptAssistant(
    async () => ({ accessToken: 'fixture-token' }),
    (async () => {
      const output =
        round++ === 0
          ? [{ type: 'function_call', id: '1', call_id: 'c1', name: 'list_units', arguments: '{}' }]
          : [];
      return new Response(
        `data: ${JSON.stringify({ type: 'response.completed', response: { output } })}\n\n` +
          (round === 2
            ? 'data: {"type":"response.output_text.delta","delta":"No units returned."}\n\n'
            : ''),
        { status: 200 },
      );
    }) as typeof fetch,
  );
  vi.spyOn(ports, 'deps').mockReturnValue({ ...ports.deps(), assistant: factory });
  const logging = await import('../infra/log.js');
  const faults: unknown[] = [];
  vi.spyOn(logging, 'failed').mockImplementation((_what, cause) => {
    faults.push(cause);
  });
  const access = await import('../mcp/caller.js');
  const guarded = vi.spyOn(access, 'guard');
  const response = await ask({ question: 'List units', confirmed: true });
  expect(guarded).toHaveBeenCalledWith(
    null,
    expect.objectContaining({
      person: expect.objectContaining({ id: named.id, role: named.role }),
    }),
    false,
    'list_units',
  );
  expect(faults).toEqual([]);
  expect(await response.clone().json()).toEqual({ text: 'No units returned.', model: 'gpt-4.1' });
  expect(response.status, JSON.stringify(faults)).toBe(200);
  const rows = await db.select().from(audit).where(eq(audit.actorId, 'assistant-owner'));
  expect(rows.some((row) => row.action === 'assistant.ask')).toBe(true);
  const allCalls = await db.select().from(audit);
  const calls = allCalls.filter((row) => row.action === 'assistant.read');
  expect(calls).toHaveLength(1);
  expect(JSON.stringify(calls)).not.toContain('fixture-token');
});
