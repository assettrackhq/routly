import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { withOrg } from '../db/org.js';
import { personNow } from '../domain/core/index.js';
import { assistantAllowed, assistantProposes, type Caller, type PersonCaller } from './caller.js';
import { SERVED } from './handlers.js';
import { createProposalTurn } from './proposals.js';
import { createFleetMcpServer } from './server.js';

/// The in-process MCP server one question talks to: the reads the person's role allows, and a
/// write tool that becomes a proposal instead of running.
export async function openAssistantReads(person: PersonCaller, signal?: AbortSignal) {
  const turn = createProposalTurn();
  const current = async (): Promise<Caller> =>
    await withOrg(person.orgId, async () => {
      const found = await personNow(person.id);
      return found
        ? { key: null, person: { ...found, orgId: person.orgId }, assistantTurn: turn }
        : { key: null };
    });
  const server = createFleetMcpServer(current, { provider: true });
  const client = new Client({ name: 'routly-console-assistant', version: '1.0.0' });
  const [toProvider, toServer] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(toServer), client.connect(toProvider)]);
  const listed = await client.listTools();
  const owner = (await current()).person;
  const offered = (tool: (typeof SERVED)[number]) =>
    owner && (tool.writes ? assistantProposes(tool, owner) : assistantAllowed(tool, owner));
  const allowed = new Set(SERVED.filter(offered).map((tool) => tool.name));
  return {
    tools: listed.tools
      .filter((tool) => allowed.has(tool.name))
      .map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    proposals: turn.proposals,
    async call(name: string, args: Record<string, unknown>) {
      const result = await client.callTool({ name, arguments: args }, undefined, { signal });
      return 'structuredContent' in result ? result.structuredContent : result.content;
    },
    async close() {
      await Promise.allSettled([client.close(), server.close()]);
    },
  };
}
