// Bounds the whole provider conversation. HTTP refuses oversized bodies; a tool response
// reports its size instead of silently dropping stored fleet records from the answer.
import { assistantProtocol } from '@routly/contract/plain';
import { num } from './env.js';
import { SECOND_MS } from './time.js';

export const assistantLimits = {
  assistant: {
    timeout: num('FS_ASSISTANT_TIMEOUT_SECONDS', 90) * SECOND_MS,
    model: process.env.FS_CHATGPT_MODEL ?? 'gpt-4.1',
    roundsMost: assistantProtocol.roundsMost,
    /// Total function calls across all rounds; excess provider output is refused.
    callsMost: 8,
    requestBytes: assistantProtocol.requestBytes,
    responseBytes: assistantProtocol.responseBytes,
    toolResultChars: assistantProtocol.toolResultChars,
    answerChars: assistantProtocol.answerChars,
    /// Shortens audit metadata only; answers and reads are bounded or refused.
    auditArgChars: 2_000,
  },
};
