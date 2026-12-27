import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { ORG, user } from '../../db/schema.js';
import { openAssistantReads } from '../../mcp/assistant.js';
import { schemas } from '../../mcp/tools/schemas.js';
import type { AssistantRequest } from '../../ports/assistant.js';
import { createChatGptAssistant, type ProviderError } from './provider.js';

const person = { id: 'person', name: 'Ana', role: 'viewer' as const, actions: [] };
const tools = [
  {
    type: 'function' as const,
    name: 'list_units',
    description: 'Units',
    inputSchema: { type: 'object' },
  },
];
const credential = async () => ({ accessToken: 'fixture-token-not-a-secret' });
const encoder = new TextEncoder();
function stream(events: unknown[], broken = false): typeof fetch {
  return async (_url, init) => {
    const received = JSON.parse(String(init?.body)) as { tools: { type: string }[] };
    expect(received.tools.every((tool) => tool.type === 'function')).toBe(true);
    const payload = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
    return new Response(encoder.encode(payload + (broken ? 'data: {' : '')), { status: 200 });
  };
}
function completed(name = 'list_units', args = '{}') {
  return {
    type: 'response.completed',
    response: {
      output: [{ type: 'function_call', id: '1', call_id: 'c1', name, arguments: args }],
    },
  };
}
function answer(fetcher: typeof fetch, call: AssistantRequest['call'] = async () => ({})) {
  return createChatGptAssistant(credential, fetcher).answer({
    question: 'Q',
    person,
    tools,
    signal: AbortSignal.timeout(1000),
    call,
  });
}
function assertStrict(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  const schema = value as Record<string, unknown>;
  if (schema.properties && typeof schema.properties === 'object') {
    expect(schema.required, JSON.stringify(schema)).toEqual(Object.keys(schema.properties));
  }
  Object.values(schema).forEach(assertStrict);
}
describe('ChatGPT Responses/SSE provider', () => {
  it('converts the real guarded catalog to strict nested schemas and restores optional arguments', async () => {
    await db.insert(user).values({
      ...person,
      role: 'owner',
      email: 'provider-catalog@example.com',
      passwordHash: '',
    });
    const session = await openAssistantReads({ ...person, role: 'owner', orgId: ORG });
    try {
      expect(session.tools.map((tool) => tool.name)).toContain('test_alert');
      let calls = 0;
      const fetched = async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        const unit = body.tools.find((tool: { name: string }) => tool.name === 'list_units');
        expect(unit).toMatchObject({ strict: true });
        expect(unit.parameters.required).toEqual(['status', 'fields', 'cursor', 'limit']);
        expect(unit.parameters.properties.status).toMatchObject({ type: ['string', 'null'] });
        expect(unit.parameters.properties.fields.items.type).toBe('string');
        expect(unit.parameters.properties.status.enum.includes(null)).toBe(true);
        for (const tool of body.tools as { parameters: unknown }[]) assertStrict(tool.parameters);
        const optional = { status: null, fields: null, cursor: null, limit: null };
        if (calls++ === 1)
          expect(body.input[1]).toMatchObject({ type: 'function_call', call_id: 'c1' });
        const output =
          calls === 1 ? completed(undefined, JSON.stringify(optional)).response.output : [];
        return stream([
          { type: 'response.completed', response: { output } },
          { type: 'response.output_text.delta', delta: 'Answer.' },
        ])('', init);
      };
      const result = await createChatGptAssistant(credential, fetched as typeof fetch).answer({
        question: 'Q',
        person,
        tools: session.tools,
        signal: AbortSignal.timeout(1000),
        call: async (_name, args) => {
          expect(z.object(schemas.list_units).safeParse(args).success).toBe(true);
          return {};
        },
      });
      expect(result.text).toBe('Answer.');
      expect(calls).toBe(2);
      const alert = {
        name: 'Nested optionals',
        level: 'high',
        trigger: { kind: 'stopped' },
        actions: [{ kind: 'task', assignee: null, note: 'A required null is kept.' }],
        enabled: null,
        timing: {
          forAtLeastS: null,
          ignoreUnderS: null,
          cooldownMin: null,
          capPerDay: null,
        },
        units: { unitIds: [], groupIds: [], driverIds: null, driverGroupIds: null },
        filters: null,
        edges: null,
        activeFrom: null,
        activeTo: null,
      };
      // Required nullable task.assignee stays null; all optional placeholders disappear.
      let nested = false;
      let received: Record<string, unknown> = {};
      let nestedRounds = 0;
      const nestedFetch: typeof fetch = async (...parameters) =>
        stream(
          nestedRounds++ === 0
            ? [
                completed(
                  'test_alert',
                  JSON.stringify({ alertId: null, alert, unitId: 'u', days: 7 }),
                ),
              ]
            : [
                { type: 'response.completed', response: { output: [] } },
                { type: 'response.output_text.delta', delta: 'Nested answer.' },
              ],
        )(...parameters);
      await createChatGptAssistant(credential, nestedFetch).answer({
        question: 'Q',
        person,
        tools: session.tools,
        signal: AbortSignal.timeout(1000),
        call: async (name, args) => {
          expect(name).toBe('test_alert');
          received = args;
          nested = true;
          return {};
        },
      });
      expect(nested).toBe(true);
      const parsed = z.object(schemas.test_alert).safeParse(received);
      expect(parsed.error).toBeUndefined();
      expect(received.alert).toHaveProperty('enabled', undefined);
      expect(received.alert).toHaveProperty('timing.forAtLeastS', undefined);
      expect(received.alert).toHaveProperty('actions.0.assignee', null);
    } finally {
      await session.close();
    }
  });
  it('rejects forged tool names, invalid arguments and incomplete streams', async () => {
    const invoked = async () => {
      throw new Error('must not execute');
    };
    await expect(answer(stream([completed('change_password')]), invoked)).rejects.toThrow(
      'unavailable tool',
    );
    for (const source of [stream([], true), stream([{ type: 'response.completed' }])]) {
      await expect(answer(source)).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    }
  });
  it('refuses oversized reads and never silently truncates them', async () => {
    const result = answer(stream([completed()]), async () => ({ data: 'x'.repeat(50_001) }));
    await expect(result).rejects.toMatchObject({
      code: 'TOO_BIG',
    } satisfies Partial<ProviderError>);
  });
});
