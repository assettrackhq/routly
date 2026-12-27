// Questions → Answers over the person's live role. Every request gets a fresh guarded read session.
import type { AssistantAnswer } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { setting } from '../../db/schema.js';
import { openAssistantReads } from '../../mcp/assistant.js';
import type { PersonCaller } from '../../mcp/caller.js';
import { deps } from '../../ports/index.js';
import { ProviderError } from './provider.js';

export async function askAssistant(input: {
  question: string;
  person: PersonCaller;
  signal: AbortSignal;
}): Promise<AssistantAnswer> {
  const row = (
    await db
      .select({ value: setting.value })
      .from(setting)
      .where(eq(setting.key, 'assistantEnabled'))
  )[0];
  if (row?.value !== true) {
    throw new ProviderError('THE_ASSISTANT_IS_OFF', 'The assistant is off.');
  }
  const assistant = deps().assistant;
  if (!assistant) throw new ProviderError('NOT_CONNECTED', 'The ChatGPT account is not connected.');
  const reads = await openAssistantReads(input.person);
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(limits.assistant.timeout)]);
  try {
    return await assistant.answer({ ...input, signal, ...reads });
  } finally {
    await reads.close();
  }
}
