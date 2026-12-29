import { assistantProtocol } from '@routly/contract/plain';
import { num, within } from './env.js';
import { MINUTE_MS, SECOND_MS } from './time.js';
export const assistantLimits = {
  assistant: {
    // A disabled, unconnected assistant has no provider request to time out. Its optional
    // environment value must not stop the whole install importing these shared limits.
    get timeout() {
      return num('FS_ASSISTANT_TIMEOUT_SECONDS', 90) * SECOND_MS;
    },
    /// How many changes one answer may propose. A model turn that asks for more has the extras
    /// refused rather than burying the person in confirmation buttons.
    get proposalsMost() {
      return within('FS_ASSISTANT_PROPOSALS_MOST', 3, { min: 1, max: 8, whole: true });
    },
    /// How long a proposal waits for the person's confirmation before it is stale and refused.
    get proposalTtl() {
      return (
        within('FS_ASSISTANT_PROPOSAL_MINUTES', 15, { min: 1, max: 240, whole: true }) * MINUTE_MS
      );
    },
    model: process.env.FS_CHATGPT_MODEL || 'gpt-4.1',
    ...assistantProtocol,
    callsMost: 8,
    chatgpt: {
      /// A token this close to expiry is renewed before a question goes out, so the call does not
      /// race the expiry clock.
      refreshLeewayMs: num('FS_CHATGPT_REFRESH_LEEWAY_SECONDS', 60) * SECOND_MS,
      /// Protects the install: a stalled renewal ends so a question cannot hang past its deadline
      /// and the shared refresh promise is released for the next question.
      refreshTimeoutMs: num('FS_CHATGPT_REFRESH_TIMEOUT_SECONDS', 20) * SECOND_MS,
      /// Protects Disconnect: a revocation that does not answer in time is reported unconfirmed and
      /// the local credential is still deleted.
      revokeTimeoutMs: num('FS_CHATGPT_REVOKE_TIMEOUT_SECONDS', 10) * SECOND_MS,
    },
  },
};
