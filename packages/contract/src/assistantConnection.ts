// A person connects their own ChatGPT plan to this install. The tokens never cross this API: the
// CLI on their computer obtains them from OpenAI and deposits them once, over HTTPS, into the
// approval `routly login` already uses. What this surface answers is whether a connection exists.
import { z } from 'zod';
import { answer, apiError, isoDate } from './primitives.js';
import type { Route } from './route.js';

/// Where a person checks what their own plan has used, and disconnects an app they no longer want.
export const CHATGPT_USAGE_URL = 'https://chatgpt.com/settings/usage';

/// The signed-in person's own connection. It carries no token, no email subject and nothing of
/// another person's plan.
export const chatGptConnection = answer({
  connected: z.boolean(),
  account: z
    .string()
    .nullable()
    .describe('The connected ChatGPT account, when the install knows it.'),
  workspace: z
    .string()
    .nullable()
    .describe('The ChatGPT workspace the issued client is bound to, when the ID token names one.'),
  model: z
    .string()
    .nullable()
    .describe('The model this account offered for answers, when connected.'),
  connectedAt: isoDate.nullable(),
  usageUrl: z.string().describe('Where the person checks their own plan usage.'),
  canConnect: z
    .boolean()
    .describe('This install can accept a connection: it has a sealing key set.'),
}).meta({ id: 'ChatGptConnection' });
export type ChatGptConnection = z.infer<typeof chatGptConnection>;

/// What the CLI posts after the person approved its code in the console and finished the browser
/// sign-in. Every field is checked server-side; nothing the CLI says about identity is trusted.
export const chatGptDeposit = z
  .strictObject({
    deposit: z
      .string()
      .min(1)
      .describe('The one-time secret the approved device poll handed back.'),
    clientId: z.string().min(1).describe('The issued client ID from the OpenAI registration.'),
    hostId: z.string().min(1).describe('This install host’s stable ext_agent_host_id.'),
    nonce: z.string().min(1).describe('The nonce this authorization attempt sent.'),
    idToken: z.string().min(1),
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1),
    expiresIn: z.number().int().min(1).max(86_400),
    scope: z.string().min(1).describe('The scopes the token endpoint granted, space-separated.'),
  })
  .meta({ id: 'ChatGptDeposit' });
export type ChatGptDeposit = z.infer<typeof chatGptDeposit>;

/// What Disconnect says: whether OpenAI confirmed the renewable session ended. When it did not,
/// the credential is still gone from this install and the console tells the person to finish the
/// removal at OpenAI.
export const chatGptDisconnected = answer({
  revoked: z.boolean(),
}).meta({ id: 'ChatGptDisconnected' });
export type ChatGptDisconnected = z.infer<typeof chatGptDisconnected>;

export const ASSISTANT_CONNECTION_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/ask-panel/connection',
    summary: 'The signed-in person’s own ChatGPT plan connection; nothing of anyone else’s.',
    action: null,
    answers: {
      200: chatGptConnection,
      401: apiError,
      403: apiError,
      413: apiError,
      429: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/ask-panel/connection',
    summary:
      'Deposit the ChatGPT plan tokens a terminal obtained, under the approval the person gave in ' +
      'the console. The install verifies the ID token and scope before storing anything.',
    action: null,
    body: chatGptDeposit,
    answers: {
      201: chatGptConnection,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      410: apiError,
      413: apiError,
      429: apiError,
      502: apiError,
    },
  },
  {
    method: 'delete',
    path: '/v1/ask-panel/connection',
    summary:
      'Disconnect the signed-in person’s own ChatGPT plan: revoke the renewable session at OpenAI ' +
      'and delete the credential here.',
    action: null,
    answers: {
      200: chatGptDisconnected,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
      429: apiError,
    },
  },
];
