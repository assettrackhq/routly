import { z } from 'zod';
import { assistantProtocol } from './plain/assistant.js';
import { apiError } from './primitives.js';
import type { Route } from './route.js';

const question = z.string().trim().min(1).max(assistantProtocol.questionMost);
export const assistantQuestion = z.strictObject({ question, confirmed: z.literal(true) });
const errorCode = z.enum([
  'unsupported_model',
  'NOT_CONNECTED',
  'THE_ASSISTANT_IS_OFF',
  'PROVIDER_FAILED',
  'BAD_RESPONSE',
  'TOO_BIG',
  'ROUND_LIMIT',
  'ACCESS_REVOKED',
  'PLAN_NOT_ELIGIBLE',
  'USAGE_EXHAUSTED',
  'UNREACHABLE',
]);
export type AssistantErrorCode = z.infer<typeof errorCode>;
const error = apiError.extend({ code: errorCode.optional() }).meta({ id: 'AssistantError' });
export const assistantAnswer = z
  .strictObject({ text: z.string(), model: z.string() })
  .meta({ id: 'AssistantAnswer' });
export type AssistantAnswer = z.infer<typeof assistantAnswer>;
export const ASSISTANT_ROUTES = [
  {
    method: 'post',
    path: '/v1/ask-panel/ask',
    summary: 'Ask a read-only question over the signed-in person’s fleet data.',
    action: null,
    body: assistantQuestion.meta({ id: 'AssistantAsk' }),
    query: z.object({}),
    answers: {
      200: assistantAnswer,
      400: error,
      401: apiError,
      403: apiError,
      404: apiError,
      409: error,
      502: error,
    },
    kind: 'json',
  },
] satisfies readonly Route[];
