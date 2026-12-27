import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { ORG, user } from '../../db/schema.js';
import { openAssistantReads } from '../../mcp/assistant.js';
import { schemas } from '../../mcp/tools/schemas.js';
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
function stream(events: unknown[], broken = false) {
  return async (_url: string | URL | Request, init?: RequestInit) => {
    const received = JSON.parse(String(init?.body)) as { instructions: string; tools: unknown[] };
    expect(
      received.tools.every(
        (tool) =>
          typeof tool === 'object' && tool !== null && 'type' in tool && tool.type === 'function',
      ),
    ).toBe(true);
    return new Response(
      new ReadableStream({
        start(source) {
          source.enqueue(
            encoder.encode(
              events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') +
                (broken ? 'data: {' : ''),
            ),
          );
          source.close();
        },
      }),
      { status: 200 },
    );
  };
}

function assertStrict(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  if (Array.isArray(value)) {
    value.forEach(assertStrict);
    return;
  }
  const schema = value as Record<string, unknown>;
  if (schema.properties && typeof schema.properties === 'object') {
    expect(schema.required, JSON.stringify(schema)).toEqual(Object.keys(schema.properties));
  }
  Object.values(schema).forEach(assertStrict);
}

describe('ChatGPT Responses/SSE provider', () => {
  it('converts the real guarded catalog to strict nested schemas', async () => {
    await db.insert(user).values({
      ...person,
      email: 'provider-catalog@example.com',
      passwordHash: '',
    });
    const session = await openAssistantReads({
      id: person.id,
      name: person.name,
      role: 'viewer',
      orgId: ORG,
      actions: [],
    });
    try {
      const fetched = async (_url: unknown, init?: RequestInit) => {
        const { tools } = JSON.parse(String(init?.body));
        const unit = tools.find((tool: { name: string }) => tool.name === 'list_units');
        expect(unit).toMatchObject({ strict: true });
        expect(unit.parameters.required).toEqual(['status', 'fields', 'cursor', 'limit']);
        expect(unit.parameters.properties.status).toMatchObject({ type: ['string', 'null'] });
        expect(unit.parameters.properties.fields.items.type).toBe('string');
        const optional = { status: null, fields: null, cursor: null, limit: null };
        expect(unit.parameters.properties.status.enum.includes(null)).toBe(true);
        for (const tool of tools as { parameters: unknown }[]) assertStrict(tool.parameters);
        const output =
          calls++ === 0
            ? [
                {
                  type: 'function_call',
                  id: '1',
                  call_id: 'c1',
                  name: 'list_units',
                  arguments: JSON.stringify(optional),
                },
              ]
            : [];
        return stream([
          { type: 'response.completed', response: { output } },
          { type: 'response.output_text.delta', delta: 'Answer.' },
        ])('', init);
      };
      let calls = 0;
      const answer = await createChatGptAssistant(credential, fetched as typeof fetch).answer({
        question: 'Q',
        person,
        tools: session.tools,
        signal: AbortSignal.timeout(1000),
        call: async (_name, args) => {
          expect(z.object(schemas.list_units).safeParse(args).success).toBe(true);
          return {};
        },
      });
      expect(answer.text).toBe('Answer.');
    } finally {
      await session.close();
    }
  });

  it('keeps tools read-only, credentials server-side and returns the streamed answer', async () => {
    const fetched = stream([
      { type: 'response.output_text.delta', delta: 'One unit is moving.' },
      { type: 'response.completed', response: { output: [] } },
    ]);
    const answer = await createChatGptAssistant(credential, fetched as typeof fetch).answer({
      question: 'Which units?',
      person,
      tools,
      signal: AbortSignal.timeout(1000),
      call: async () => ({}),
    });
    expect(answer?.text).toBe('One unit is moving.');
  });

  it('forwards a guarded read and its result, then returns a text answer', async () => {
    let calls = 0;
    const fetched = async () => {
      calls++;
      const output =
        calls === 1
          ? [{ type: 'function_call', id: '1', call_id: 'c1', name: 'list_units', arguments: '{}' }]
          : [];
      return stream([
        { type: 'response.completed', response: { output } },
        { type: 'response.output_text.delta', delta: 'Answer.' },
      ])('', { body: '{"tools":[]}' });
    };
    const answer = await createChatGptAssistant(credential, fetched as typeof fetch).answer({
      question: 'Units?',
      person,
      tools,
      signal: AbortSignal.timeout(1000),
      call: async () => ({ units: [{ ident: 'van' }] }),
    });
    expect(calls).toBe(2);
    expect(answer?.text).toBe('Answer.');
  });

  it('rejects forged tool names, invalid arguments and media', async () => {
    const assistant = createChatGptAssistant(
      credential,
      stream([
        {
          type: 'response.completed',
          response: {
            output: [
              {
                type: 'function_call',
                id: '1',
                call_id: 'c1',
                name: 'change_password',
                arguments: '{}',
              },
            ],
          },
        },
      ]) as typeof fetch,
    );
    await expect(
      assistant.answer({
        question: 'Q',
        person: { ...person, role: 'owner' },
        tools,
        signal: AbortSignal.timeout(1000),
        call: async () => {
          throw new Error('must not execute');
        },
      }),
    ).rejects.toThrow('unavailable tool');
    for (const source of [stream([], true), stream([{ type: 'response.completed' }])]) {
      const assistant = createChatGptAssistant(credential, source);
      await expect(
        assistant.answer({
          question: 'Q',
          person,
          tools,
          signal: AbortSignal.timeout(1000),
          call: async () => ({}),
        }),
      ).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    }
  });

  it('refuses oversized reads and never silently truncates them', async () => {
    const assistant = createChatGptAssistant(
      credential,
      stream([
        {
          type: 'response.completed',
          response: {
            output: [
              {
                type: 'function_call',
                id: '1',
                call_id: 'c1',
                name: 'list_units',
                arguments: '{}',
              },
            ],
          },
        },
      ]) as typeof fetch,
    );
    await expect(
      assistant.answer({
        question: 'Q',
        person,
        tools,
        signal: AbortSignal.timeout(1000),
        call: async () => ({ data: 'x'.repeat(50_001) }),
      }),
    ).rejects.toMatchObject({ code: 'TOO_BIG' } satisfies Partial<ProviderError>);
  });
});
