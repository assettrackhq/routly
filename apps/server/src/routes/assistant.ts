// Only a human button opens this read-only path. A provider cannot choose its actor or permissions.
import { type AssistantErrorCode, assistantQuestion } from '@routly/contract';
import { allowedOf } from '@routly/contract/plain';
import { type Context, Hono } from 'hono';
import type { z } from 'zod';
import { currentOrg } from '../db/org.js';
import { askAssistant } from '../domain/assistant/index.js';
import { ProviderError } from '../domain/assistant/provider.js';
import { callerIp, writeAudit } from '../infra/audit.js';
import { failed } from '../infra/log.js';
import { bodyOf, signedIn, type Vars } from './kit.js';

export const askPanel = new Hono<Vars>();

const failureStatuses = {
  NOT_CONNECTED: 409,
  THE_ASSISTANT_IS_OFF: 409,
  PROVIDER_FAILED: 502,
  BAD_RESPONSE: 502,
  TOO_BIG: 400,
  ROUND_LIMIT: 400,
} as const satisfies Record<AssistantErrorCode, 400 | 409 | 502>;
export function failureStatus(code: string) {
  return failureStatuses[code as AssistantErrorCode] as 400 | 409 | 502 | undefined;
}

askPanel.post('/ask', signedIn, async (c) => {
  if (c.get('actingFor'))
    return c.json({ error: 'A support session cannot use the assistant.' }, 403);
  const me = c.get('user')!;
  const person = {
    id: me.id,
    name: me.name,
    role: me.role,
    actions: allowedOf(me.role),
    orgId: currentOrg(),
  };
  const body = await bodyOf<z.infer<typeof assistantQuestion>>(c);
  const parsed = body ? assistantQuestion.safeParse(body) : { success: false as const };
  if (!parsed.success) {
    await attempted(c, person, 'invalid_question');
    return c.json({ error: 'Write a question first.' }, 400);
  }
  await attempted(c, person, 'ask');
  try {
    return c.json(
      await askAssistant({ question: parsed.data.question, person, signal: c.req.raw.signal }),
    );
  } catch (error) {
    if (error instanceof ProviderError) {
      const status = failureStatus(error.code);
      if (status) return c.json({ error: error.message, code: error.code }, status);
    }
    failed('assistant ask', error, {});
    return c.json(
      { error: 'The assistant is unavailable. No fleet change was made.', code: 'PROVIDER_FAILED' },
      502,
    );
  }
});

async function attempted(c: Context<Vars>, person: { id: string; name: string }, outcome: string) {
  await writeAudit({
    actorId: person.id,
    actorName: `${person.name} (assistant ask)`,
    actorKind: 'person',
    action: 'assistant.ask',
    target: outcome,
    detail: { outcome, ip: callerIp(c) },
  });
}
