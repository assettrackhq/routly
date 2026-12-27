import { assistantProtocol } from '@routly/contract/plain';
import { num } from './env.js';
import { SECOND_MS } from './time.js';
export const assistantLimits = {
  assistant: {
    timeout: num('FS_ASSISTANT_TIMEOUT_SECONDS', 90) * SECOND_MS,
    model: process.env.FS_CHATGPT_MODEL || 'gpt-4.1',
    ...assistantProtocol,
    callsMost: 8,
    auditArgChars: 2_000,
  },
};
