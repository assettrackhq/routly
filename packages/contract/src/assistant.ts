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

/// What a proposed change addresses, resolved by the server from the fleet: never a value the
/// model wrote.
const proposalTarget = z
  .strictObject({
    kind: z.enum([
      'unit',
      'event',
      'trip',
      'zone',
      'zoneGroup',
      'unitGroup',
      'alert',
      'report',
      'dashboard',
      'settings',
      'other',
    ]),
    id: z.string(),
    name: z.string().describe('Its name in the fleet; empty when the row is gone.'),
  })
  .meta({ id: 'AssistantProposalTarget' });
export type AssistantProposalTarget = z.infer<typeof proposalTarget>;

/// One change the assistant proposes and a person must confirm. The summary is written by the
/// server from the tool and the entities it addresses, so model-written text never becomes the
/// description of a write.
export const assistantProposal = z
  .strictObject({
    id: z.string(),
    tool: z.string().describe('The MCP write tool the confirmation would run.'),
    title: z.string().describe('What the change does, in the server’s own words.'),
    summary: z
      .string()
      .describe('What would change and the entities it addresses, written by the server.'),
    targets: z.array(proposalTarget),
    expiresAt: z.string().describe('UTC time after which confirmation is refused.'),
  })
  .meta({ id: 'AssistantProposal' });
export type AssistantProposal = z.infer<typeof assistantProposal>;

export const assistantAnswer = z
  .strictObject({
    text: z.string(),
    model: z.string(),
    proposals: z.array(assistantProposal),
  })
  .meta({ id: 'AssistantAnswer' });
export type AssistantAnswer = z.infer<typeof assistantAnswer>;

export const assistantConfirm = z
  .strictObject({
    proposalId: z.string().trim().min(1).max(120),
    confirmed: z.literal(true),
  })
  .meta({ id: 'AssistantConfirm' });

export const assistantOutcome = z
  .strictObject({
    proposalId: z.string(),
    tool: z.string(),
    title: z.string(),
    summary: z.string(),
    text: z.string(),
  })
  .meta({ id: 'AssistantOutcome' });
export type AssistantOutcome = z.infer<typeof assistantOutcome>;

const confirmCode = z.enum([
  'THE_ASSISTANT_IS_OFF',
  'UNKNOWN_PROPOSAL',
  'PROPOSAL_STALE',
  'PROPOSAL_USED',
  'NOT_ALLOWED',
  'WRITE_REFUSED',
  'WRITE_FAILED',
]);
export type AssistantConfirmCode = z.infer<typeof confirmCode>;
const confirmError = apiError
  .extend({ code: confirmCode.optional() })
  .meta({ id: 'AssistantConfirmError' });
export type AssistantConfirmError = z.infer<typeof confirmError>;

export const ASSISTANT_ROUTES: Route[] = [
  {
    method: 'post',
    path: '/v1/ask-panel/ask',
    summary:
      'Ask a question over the signed-in person’s fleet data; a change the model asks for is only proposed.',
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
  {
    method: 'post',
    path: '/v1/ask-panel/confirm',
    summary: 'Confirm one change the assistant proposed, as the signed-in person.',
    action: null,
    body: assistantConfirm,
    query: z.object({}),
    answers: {
      200: assistantOutcome,
      400: confirmError,
      401: apiError,
      403: confirmError,
      404: confirmError,
      409: confirmError,
      410: confirmError,
      502: confirmError,
    },
    kind: 'json',
  },
];
