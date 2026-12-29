import { type AssistantAnswer, CHATGPT_USAGE_URL, type ChatGptConnection } from '@routly/contract';
import type { Body } from './index.js';
import { refusal, settings } from './settings.js';

// The demo answers from explicitly labeled text, never from a provider or a fleet command.

const connection: ChatGptConnection = {
  connected: false,
  account: null,
  workspace: null,
  model: null,
  connectedAt: null,
  usageUrl: CHATGPT_USAGE_URL,
  canConnect: true,
};
export function handleAssistant(
  root: string | undefined,
  method: string,
  one: string | undefined,
  _two: string | undefined,
  _query: URLSearchParams,
  body: Body,
  _seg: string[],
): AssistantAnswer | ChatGptConnection | Response | undefined {
  if (root === 'ask-panel' && one === 'connection') {
    if (method === 'GET') return connection;
    if (method === 'DELETE') return refusal('No ChatGPT connection is stored for you.', 404);
    return undefined;
  }
  if (root !== 'ask-panel' || method !== 'POST') return undefined;
  if (one === 'confirm') {
    return refusal('This change is not one the assistant proposed here. Nothing was changed.', 404);
  }
  if (one !== 'ask') return undefined;
  if (!settings.assistantEnabled)
    return refusal('Routly Answers is off. An owner can enable it under Settings → General.', 409);
  if (body.confirmed !== true)
    return refusal('Review this question and consent before sending it.', 409);
  if (typeof body.question !== 'string' || !body.question.trim())
    return refusal('Enter a question before review.', 400);
  return {
    model: 'demo.read-only',
    text: 'This is a synthetic demo response, not a ChatGPT answer.\nNo question or fleet data was sent to a provider. This untrusted text describes only the demo fleet and made no change.',
    proposals: [],
  };
}
