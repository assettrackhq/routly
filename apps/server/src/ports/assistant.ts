// The later account connection supplies the only server-side credential reader.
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
