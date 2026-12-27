import type { AssistantAnswer } from '@routly/contract';
import { afterEach, expect, it } from 'vitest';
import { handleAssistant } from './assistant';
import type { Body } from './index';
import { settings } from './settings';

const args = (body: Body): Parameters<typeof handleAssistant> => [
  'ask-panel',
  'POST',
  'ask',
  '',
  new URLSearchParams(),
  body,
  [],
];

afterEach(() => {
  settings.assistantEnabled = false;
});

it('keeps the synthetic answer off without the setting and confirmation', async () => {
  const off = handleAssistant(...args({ question: 'Which trucks?', confirmed: true })) as Response;
  expect(off).toBeInstanceOf(Response);
  expect(off.status).toBe(409);
  await expect(off.json()).resolves.toMatchObject({ error: expect.stringContaining('off') });
  settings.assistantEnabled = true;
  const unconfirmed = handleAssistant(...args({ question: 'Which trucks?' })) as Response;
  expect(unconfirmed.status).toBe(409);
});

it('labels its demo answer and makes no external request', () => {
  settings.assistantEnabled = true;
  const answer = handleAssistant(
    ...args({ question: 'Which trucks?', confirmed: true }),
  ) as AssistantAnswer;
  expect(answer.model).toBe('demo.read-only');
  expect(answer.text).toContain('synthetic demo response');
  expect(answer.text).toContain('No question or fleet data was sent to a provider');
});
