import type { AssistantAnswer } from '@routly/contract';
import { limits } from '../../config/limits.js';
import { openAssistantReads } from '../../mcp/assistant.js';
import type { PersonCaller } from '../../mcp/caller.js';
import type { AssistantRequest } from '../../ports/assistant.js';
import { deps } from '../../ports/index.js';
import { readSettings } from '../settings/index.js';
import { ProviderError } from './provider.js';

export async function askAssistant(
  input: Omit<AssistantRequest, 'tools' | 'call'> & { person: PersonCaller },
): Promise<AssistantAnswer> {
  const assistant = deps().assistant;
  const enabled = (await readSettings()).assistantEnabled;
  if (!enabled) throw new ProviderError('THE_ASSISTANT_IS_OFF', 'The assistant is off.');
  if (!assistant) throw new ProviderError('NOT_CONNECTED', 'The ChatGPT account is not connected.');
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(limits.assistant.timeout)]);
  const reads = await openAssistantReads(input.person, signal);
  try {
    const { proposals, ...io } = reads;
    const answer = await assistant.answer({ ...input, signal, ...io });
    return { ...answer, proposals };
  } finally {
    await reads.close();
  }
}
