// A real MCP session, with the person's role read again before every tool execution.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { allowedOf } from '@routly/contract/plain';
import { withOrg } from '../db/org.js';
import { personNow } from '../domain/core/index.js';
import { assistantAllowed, type Caller, type PersonCaller } from './caller.js';
import { SERVED } from './handlers.js';
import { createFleetMcpServer } from './server.js';

export async function openAssistantReads(person: PersonCaller) {
  const current = async (): Promise<Caller> =>
    await withOrg(person.orgId, async () => {
      const found = await personNow(person.id);
      return found
        ? { key: null, person: { ...found, orgId: person.orgId, actions: allowedOf(found.role) } }
        : { key: null };
    });
  const server = createFleetMcpServer(current);
  const client = new Client({ name: 'routly-console-assistant', version: '1.0.0' });
  const [toProvider, toServer] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(toServer), client.connect(toProvider)]);
  const listed = await client.listTools();
  // No promotion adds a tool to an already-consented question. Each execution still re-reads the role,
  // and a private or write tool forged by its name meets the shared server guard.
  const owner = (await current()).person;
  const allowed = new Set(
    SERVED.filter((tool) => owner && assistantAllowed(tool, owner)).map((tool) => tool.name),
  );
  return {
    tools: listed.tools
      .filter((tool) => allowed.has(tool.name))
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
    async call(name: string, args: Record<string, unknown>) {
      const result = await client.callTool({ name, arguments: args });
      return 'structuredContent' in result ? result.structuredContent : result.content;
    },
    async close() {
      await Promise.allSettled([client.close(), server.close()]);
    },
  };
}
