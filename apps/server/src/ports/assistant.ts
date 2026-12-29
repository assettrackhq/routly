import type { Role } from '@routly/contract';

export type AssistantPerson = { id: string; name: string; role: Role; orgId?: string };
export type AssistantCredential = { accessToken: string; model?: string };

export interface AssistantRequest {
  question: string;
  person: AssistantPerson;
  signal: AbortSignal;
  tools: { name: string; description?: string; inputSchema: unknown }[];
  call(name: string, args: Record<string, unknown>): Promise<unknown>;
}
export interface Assistant {
  answer(request: AssistantRequest): Promise<{ text: string; model: string }>;
}
