// This port hides the provider credential entirely from the browser and MCP. The account
// connection supplies its server-side reader later; no reader is inferred from a setting.
import type { Action, Role } from '@routly/contract';

export type AssistantPerson = { id: string; name: string; role: Role; actions: Action[] };
export type AssistantCredential = { accessToken: string };
export type AssistantToolCall = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export interface AssistantRequest {
  question: string;
  person: AssistantPerson;
  signal: AbortSignal;
  tools: { name: string; description?: string; inputSchema: unknown }[];
  call: AssistantToolCall;
}

export interface Assistant {
  answer(request: AssistantRequest): Promise<{ text: string; model: string }>;
}
