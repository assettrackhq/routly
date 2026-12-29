// Signing a terminal in from the console: the CLI asks for a code, a person approves it in the
// console, and the CLI's next poll is handed a key, once. The device code is the poller's whole
// secret; the short user code is what a person reads off one screen and types into the other.
import { z } from 'zod';
import { keyMade } from './keys.js';
import { answer, apiError, isoDate, okAnswer } from './primitives.js';
import type { Route } from './route.js';

export const DEVICE_STATES = ['pending', 'approved', 'denied', 'used'] as const;

/// What an approval is for: signing a terminal in with a fresh key, or handing a person's own
/// ChatGPT plan credential to the install they are signed in to.
export const DEVICE_PURPOSES = ['login', 'chatgpt'] as const;

export const deviceStart = z
  .object({
    client: z
      .string()
      .optional()
      .describe(
        'What the terminal calls itself, shown to the person who approves it; cut to 120 characters.',
      ),
    purpose: z
      .enum(DEVICE_PURPOSES)
      .optional()
      .describe('`chatgpt` approves handing a ChatGPT plan credential to this install, not a key.'),
  })
  .meta({ id: 'DeviceStart' });
export type DeviceStart = z.infer<typeof deviceStart>;

export const deviceCode = answer({
  deviceCode: z.string().describe('The poller keeps this and sends it to /v1/device/token.'),
  userCode: z.string().describe('What the person types into the console, like BCDF-GHJK.'),
  verifyPath: z.string().describe('The console page that approves it, on the same host.'),
  interval: z.number().describe('Seconds between polls.'),
  expiresIn: z.number().describe('Seconds until the code stops working.'),
  hostId: z
    .string()
    .optional()
    .describe('This install host’s stable `ext_agent_host_id`, for a ChatGPT plan connection.'),
}).meta({ id: 'DeviceCode' });
export type DeviceCode = z.infer<typeof deviceCode>;

export const devicePoll = z.object({ deviceCode: z.string().min(1) }).meta({ id: 'DevicePoll' });

/// Approving a sign-in. A `login` code names the key it mints; a `chatgpt` code mints no key,
/// so it carries no name.
export const deviceApprove = z
  .object({ name: z.string().trim().min(1).max(120).optional() })
  .meta({ id: 'DeviceApprove' });

/// What a poll gets once a ChatGPT plan handoff is approved: a one-time deposit secret, never a
/// key, which the terminal posts back with the tokens it holds.
export const chatGptDepositSecret = answer({
  state: z.literal('approved'),
  deposit: z.string().describe('One-time secret for POST /v1/ask-panel/connection.'),
}).meta({ id: 'ChatGptDepositSecret' });
export type ChatGptDepositSecret = z.infer<typeof chatGptDepositSecret>;

/// A poll's 200: a login key for a `login` code, or the one-time deposit secret for a `chatgpt` one.
export const deviceTokenAnswer = z
  .union([keyMade, chatGptDepositSecret])
  .meta({ id: 'DeviceTokenAnswer' });
export type DeviceTokenAnswer = z.infer<typeof deviceTokenAnswer>;

export const devicePending = answer({
  state: z.literal('pending'),
  interval: z.number(),
}).meta({ id: 'DevicePending' });
export type DevicePending = z.infer<typeof devicePending>;

/// A request as the approving person sees it: who asked, from where, and what became of it.
export const deviceRequest = answer({
  userCode: z.string(),
  client: z.string(),
  ip: z.string(),
  purpose: z.enum(DEVICE_PURPOSES),
  state: z.enum(DEVICE_STATES),
  createdAt: isoDate,
  expiresAt: isoDate,
}).meta({ id: 'DeviceRequest' });
export type DeviceRequest = z.infer<typeof deviceRequest>;

export const DEVICE_ROUTES: Route[] = [
  {
    method: 'post',
    path: '/v1/device',
    summary:
      'Start a sign-in from a terminal. Anyone may ask; only a person in the console approves.',
    action: null,
    body: deviceStart,
    answers: { 201: deviceCode, 400: apiError, 413: apiError, 429: apiError },
  },
  {
    method: 'post',
    path: '/v1/device/token',
    summary: 'Poll for the key. It is in the first answer after approval and in no other.',
    action: null,
    body: devicePoll,
    answers: {
      200: deviceTokenAnswer,
      202: devicePending,
      400: apiError,
      403: apiError,
      404: apiError,
      410: apiError,
      413: apiError,
    },
  },
  {
    method: 'get',
    path: '/v1/device/{code}',
    summary: 'A sign-in waiting for approval, by the code the terminal printed.',
    action: null,
    answers: { 200: deviceRequest, 401: apiError, 404: apiError, 413: apiError, 429: apiError },
  },
  {
    method: 'post',
    path: '/v1/device/{code}/approve',
    summary:
      "Approve a sign-in with a key of the approver's own, by its name. The key is minted on the " +
      'next poll and acts with the approver’s role.',
    action: null,
    body: deviceApprove,
    answers: {
      200: deviceRequest,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
      429: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/device/{code}/deny',
    summary: 'Refuse a sign-in. The terminal is told on its next poll.',
    action: null,
    answers: {
      200: okAnswer,
      401: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
      429: apiError,
    },
  },
];
