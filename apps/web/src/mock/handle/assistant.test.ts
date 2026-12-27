import type { AssistantAnswer } from '@routly/contract';
import { afterEach, expect, it } from 'vitest';
import { handleAssistant } from './assistant';
import { settings } from './settings';

const question = new URLSearchParams();
const args = (confirmed?: boolean): Parameters<typeof handleAssistant> => [
  'ask-panel',
  'POST',
  'ask',
  '',
  question,
  { question: 'Which trucks?', confirmed },
  [],
];
const answer = (confirmed?: boolean) => handleAssistant(...args(confirmed));
afterEach(() => {
  settings.assistantEnabled = false;
});
it('keeps the synthetic answer off without the setting and confirmation', async () => {
  const off = answer(true) as Response;
  expect(off).toBeInstanceOf(Response);
  expect(off.status).toBe(409);
  await expect(off.json()).resolves.toMatchObject({ error: expect.stringContaining('off') });
  settings.assistantEnabled = true;
  const unconfirmed = answer() as Response;
  expect(unconfirmed.status).toBe(409);
});
it('labels its demo answer and makes no external request', () => {
  settings.assistantEnabled = true;
  const result = answer(true) as AssistantAnswer;
  expect(result.model).toBe('demo.read-only');
  expect(result.text).toContain('synthetic demo response');
  expect(result.text).toContain('No question or fleet data was sent to a provider');
});
