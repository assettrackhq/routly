import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { withOrg } from '../db/org.js';
import { personNow } from '../domain/core/index.js';
import { assistantAllowed, type Caller, type PersonCaller } from './caller.js';
import { SERVED } from './handlers.js';
import { createFleetMcpServer } from './server.js';
export async function openAssistantReads(person: PersonCaller, signal?: AbortSignal) {
  const current = async (): Promise<Caller> =>
    await withOrg(person.orgId, async () => {
      const found = await personNow(person.id);
      return found ? { key: null, person: { ...found, orgId: person.orgId } } : { key: null };
    });
  const server = createFleetMcpServer(current);
  const client = new Client({ name: 'routly-console-assistant', version: '1.0.0' });
  const [toProvider, toServer] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(toServer), client.connect(toProvider)]);
  const listed = await client.listTools();
  const owner = (await current()).person;
  const allowed = new Set(
    SERVED.filter((tool) => owner && assistantAllowed(tool, owner)).map((tool) => tool.name),
  );
  return {
    tools: listed.tools
      .filter((tool) => allowed.has(tool.name))
      .map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    async call(name: string, args: Record<string, unknown>) {
      const result = await client.callTool({ name, arguments: args }, undefined, { signal });
      return 'structuredContent' in result ? result.structuredContent : result.content;
    },
    async close() {
      await Promise.allSettled([client.close(), server.close()]);
    },
  };
}
