import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { hashPassword } from '../auth/password.js';
import { db } from '../db/client.js';
import { audit, ORG, user } from '../db/schema.js';
import { createChatGptAssistant } from '../domain/assistant/provider.js';
import * as logging from '../infra/log.js';
import * as access from '../mcp/caller.js';
import * as ports from '../ports/index.js';
import { failureStatus } from './assistant.js';
import type { Vars } from './kit.js';

const password = 'in-process assistant fixture';
const named = {
  id: 'assistant-owner',
  email: 'assistant-owner@example.com',
  name: 'Owner',
  role: 'owner' as const,
};
await db.insert(user).values({ ...named, passwordHash: await hashPassword(password) });
const app = buildApp(ports.deps());
async function request(path: string, body: unknown, cookie = '') {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
}
const cookie =
  (await request('/v1/auth/sign-in', { email: named.email, password })).headers.get('set-cookie') ??
  '';
const ask = (body: unknown, as = cookie) => request('/v1/ask-panel/ask', body, as);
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
it('audits valid attempts and invalid refusals without question or credential text', async () => {
  const question = 'Find Question-TEXT-123 near credential-fixture-value';
  expect((await ask({ question, confirmed: true })).status).toBe(409);
  expect((await ask({ question: `${question}${'x'.repeat(4001)}`, confirmed: true })).status).toBe(
    400,
  );
  const rows = (await db.select().from(audit)).filter((row) => row.actorId === named.id);
  expect(rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ action: 'assistant.ask', target: 'ask' }),
      expect.objectContaining({ action: 'assistant.refused', target: 'invalid_question' }),
    ]),
  );
  expect(JSON.stringify(rows)).not.toContain('Question-TEXT-123');
  expect(JSON.stringify(rows)).not.toContain('credential-fixture-value');
});
it('refuses support sessions', async () => {
  const supportUser = (await db.select().from(user).where(eq(user.id, named.id)))[0]!;
  const support = new Hono<Vars>()
    .use('/v1/*', async (c, next) => {
      c.set('session', { user: supportUser, org: ORG });
      c.set('actingFor', { name: 'Support', until: new Date().toISOString(), readOnly: true });
      await next();
    })
    .route('/', app);
  const response = await support.request('/v1/ask-panel/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'Q', confirmed: true }),
  });
  expect(response.status).toBe(403);
});
it('requires a person, confirmation and a real guarded read', async () => {
  expect(['TOO_BIG', 'ROUND_LIMIT', 'unsupported_model'].map(failureStatus)).toEqual([
    400, 400, 409,
  ]);
  expect((await ask({ question: 'Q', confirmed: true }, '')).status).toBe(401);
  expect((await ask({ question: 'Q', confirmed: false })).status).toBe(400);
  expect((await ask({ question: 'x'.repeat(4001), confirmed: true })).status).toBe(400);
  const supportLogger = vi.spyOn(logging, 'failed');
  const accessGuard = vi.spyOn(access, 'guard');
  let providerCalls = 0;
  const factory = createChatGptAssistant(
    async () => ({ accessToken: 'fixture-token' }),
    (async () =>
      new Response(
        `data: ${JSON.stringify({ type: 'response.completed', response: { output: providerCalls++ === 0 ? [{ type: 'function_call', id: '1', call_id: 'c1', name: 'list_units', arguments: '{}' }] : [] } })}\n\n` +
          (providerCalls === 2
            ? 'data: {"type":"response.output_text.delta","delta":"No units returned."}\n\n'
            : ''),
        { status: 200 },
      )) as typeof fetch,
  );
  vi.spyOn(ports, 'deps').mockReturnValue({ ...ports.deps(), assistant: factory });
  const response = await ask({ question: 'List units', confirmed: true });
  const faults: unknown[] = supportLogger.mock.calls.map(([, cause]) => cause);
  const identity = expect.objectContaining({
    person: expect.objectContaining({ id: named.id, role: named.role }),
  });
  expect(accessGuard).toHaveBeenCalledWith(null, identity, false, 'list_units');
  expect(faults).toEqual([]);
  expect(await response.clone().json()).toEqual({
    text: 'No units returned.',
    model: 'gpt-4.1',
    proposals: [],
  });
  expect(response.status, JSON.stringify(faults)).toBe(200);
  const rows = await db.select().from(audit);
  expect(rows.some((row) => row.actorId === named.id && row.action === 'assistant.ask')).toBe(true);
  const calls = rows.filter((row) => row.action === 'assistant.read');
  expect(calls).toHaveLength(1);
  expect(JSON.stringify(calls)).not.toContain('fixture-token');
});
