// OpenAI checks a domain before a directory app may go live. This publishes exactly the token an
// owner saved, never an arbitrary text file, another setting or the rest of the settings object.
import { Hono } from 'hono';
import { readOpenAiChallenge } from '../domain/settings/index.js';
import type { Vars } from './kit.js';

export const openAiChallenge = new Hono<Vars>();

openAiChallenge.get('/', async (c) => {
  // Like the public brand, an anonymous call has no tenant of its own. A multi-organization
  // installation has no default organization and therefore no value to publish accidentally.
  const challenge = await readOpenAiChallenge();
  c.header('Cache-Control', 'no-store');
  if (!challenge) return c.json({ error: 'no OpenAI verification challenge is configured' }, 404);
  return c.text(challenge);
});
