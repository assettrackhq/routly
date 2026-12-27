import { expect, it } from 'vitest';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { ORG, user } from '../../db/schema.js';
import { openAssistantReads } from '../../mcp/assistant.js';
import { schemas } from '../../mcp/tools/schemas.js';
import type { AssistantRequest } from '../../ports/assistant.js';
import { createChatGptAssistant, type ProviderError } from './provider.js';

const person = { id: 'person', name: 'Ana', role: 'viewer' as const };
const tools = [
  {
    type: 'function' as const,
    name: 'list_units',
    description: 'Units',
    inputSchema: z.toJSONSchema(z.object(schemas.list_units)),
  },
];
const credential = async () => ({ accessToken: 'fixture-token-not-a-secret' });
type JsonSchema = Record<string, unknown> & {
  required: string[];
  properties: Record<string, { type: string[] | string; items: { type: string }; enum: unknown[] }>;
};
type Body = {
  tools: { parameters: JsonSchema; name: string; strict: boolean; type: string }[];
  input: unknown[];
};
function stream(
  events: unknown[] | ((body: Body, count: number) => unknown[]),
  broken = false,
): typeof fetch {
  const bodies: Body[] = [];
  return async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as Body;
    const list = typeof events === 'function' ? events(body, bodies.length) : events;
    bodies.push(body);
    const payload = list.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
    return new Response(payload + (broken ? 'data: {' : ''), { status: 200 });
  };
}
function completed(name = 'list_units', args = '{}') {
  const output = [{ type: 'function_call', id: '1', call_id: 'c1', name, arguments: args }];
  return { type: 'response.completed', response: { output } };
}
function answer(
  fetcher: typeof fetch,
  call: AssistantRequest['call'] = async () => ({}),
  offered: AssistantRequest['tools'] = tools,
) {
  return createChatGptAssistant(credential, fetcher).answer({
    question: 'Q',
    person,
    tools: offered,
    signal: AbortSignal.timeout(1000),
    call,
  });
}
function assertStrict(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  const schema = value as Record<string, unknown>;
  Object.values(schema).forEach(assertStrict);
  if (schema.properties && typeof schema.properties === 'object') {
    expect(schema.required, JSON.stringify(schema)).toEqual(Object.keys(schema.properties));
  }
}
async function roundTrip(
  offered: AssistantRequest['tools'],
  name: string,
  args: Record<string, unknown>,
) {
  const bodies: Body[] = [];
  let argument: Record<string, unknown> | undefined;
  const result = await answer(
    stream((body) => {
      for (const tool of body.tools) assertStrict(tool.parameters);
      bodies.push(body);
      const output = completed(name, JSON.stringify(args)).response.output;
      if (bodies.length > 1) output.length = 0;
      return [
        { type: 'response.completed', response: { output } },
        { type: 'response.output_text.delta', delta: 'Answer.' },
      ];
    }),
    async (_name, args) => {
      argument = args;
      return {};
    },
    offered,
  );
  expect(result.text).toBe('Answer.');
  expect(bodies).toHaveLength(2);
  expect(bodies[1]!.input[1]).toMatchObject({ type: 'function_call', call_id: 'c1' });
  return { bodies, argument };
}

it('maps the real guarded catalog through strict OpenAI schemas', async () => {
  const optional = { status: null, fields: null, cursor: null, limit: null };
  const { bodies, argument } = await roundTrip(tools, 'list_units', optional);
  const list = bodies[0]!.tools[0]!;
  expect(list.strict).toBe(true);
  expect(list.parameters.required).toEqual(['status', 'fields', 'cursor', 'limit']);
  expect(list.parameters.properties.status).toMatchObject({ type: ['string', 'null'] });
  expect(list.parameters.properties.fields!.items.type).toBe('string');
  expect(list.parameters.properties.status!.enum).toContain(null);
  expect(z.object(schemas.list_units).safeParse(argument).success).toBe(true);
});

it('restores nested optionals and retains required nulls in the real owner catalog', async () => {
  await db
    .insert(user)
    .values({ ...person, role: 'owner', email: 'provider-catalog@example.com', passwordHash: '' });
  const session = await openAssistantReads({ ...person, role: 'owner', orgId: ORG });
  try {
    expect(session.tools.map((tool) => tool.name)).toContain('test_alert');
    const timing = Object.fromEntries(
      ['forAtLeastS', 'ignoreUnderS', 'cooldownMin', 'capPerDay'].map((key) => [key, null]),
    );
    const alert = {
      name: 'Nested optionals',
      level: 'high',
      trigger: { kind: 'stopped' },
      actions: [{ kind: 'task', assignee: null, note: 'A required null is kept.' }],
      enabled: null,
      timing,
      units: { unitIds: [], groupIds: [], driverIds: null, driverGroupIds: null },
      filters: null,
      edges: null,
      activeFrom: null,
      activeTo: null,
    };
    const { argument } = await roundTrip(session.tools, 'test_alert', {
      alertId: null,
      alert,
      unitId: 'u',
      days: 7,
    });
    expect(z.object(schemas.test_alert).safeParse(argument).success).toBe(true);
    expect(argument?.alert).toHaveProperty('enabled', undefined);
    expect(argument?.alert).toHaveProperty('timing.forAtLeastS', undefined);
    expect(argument?.alert).toHaveProperty('actions.0.assignee', null);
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
  await expect(
    answer(stream([completed()]), async () => ({ data: 'x'.repeat(50_001) })),
  ).rejects.toMatchObject({ code: 'TOO_BIG' } satisfies Partial<ProviderError>);
});
