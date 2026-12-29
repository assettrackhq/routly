import {
  type AssistantConfirmCode,
  type AssistantErrorCode,
  assistantConfirm,
  assistantQuestion,
} from '@routly/contract';
import { type Context, Hono } from 'hono';
import type { z } from 'zod';
import { currentOrg } from '../db/org.js';
import { askAssistant, ProviderError } from '../domain/assistant/index.js';
import { callerIp, writeAudit } from '../infra/audit.js';
import { failed } from '../infra/log.js';
import { confirmProposal } from '../mcp/proposals.js';
import { bodyOf, signedIn, type Vars } from './kit.js';
export const askPanel = new Hono<Vars>();
const failureStatuses = {
  NOT_CONNECTED: 409,
  THE_ASSISTANT_IS_OFF: 409,
  PROVIDER_FAILED: 502,
  BAD_RESPONSE: 502,
  unsupported_model: 409,
  TOO_BIG: 400,
  ROUND_LIMIT: 400,
  ACCESS_REVOKED: 409,
  PLAN_NOT_ELIGIBLE: 409,
  USAGE_EXHAUSTED: 409,
  UNREACHABLE: 502,
} as const satisfies Record<AssistantErrorCode, 400 | 409 | 502>;
export function failureStatus(code: string) {
  return failureStatuses[code as AssistantErrorCode] as 400 | 409 | 502 | undefined;
}
askPanel.post('/ask', signedIn, async (c) => {
  if (c.get('actingFor'))
    return c.json({ error: 'A support session cannot use the assistant.' }, 403);
  const me = c.get('user');
  if (!me) return c.json({ error: 'Sign in first.' }, 401);
  const person = {
    id: me.id,
    name: me.name,
    role: me.role,
    orgId: currentOrg(),
  };
  const body = await bodyOf<z.infer<typeof assistantQuestion>>(c);
  const parsed = assistantQuestion.safeParse(body);
  if (!parsed.success) {
    await attempted(c, person, 'invalid_question', 'assistant.refused');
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
askPanel.post('/confirm', signedIn, async (c) => {
  if (c.get('actingFor'))
    return c.json({ error: 'A support session cannot confirm a proposed change.' }, 403);
  const me = c.get('user');
  if (!me) return c.json({ error: 'Sign in first.' }, 401);
  const person = { id: me.id, name: me.name, role: me.role, orgId: currentOrg() };
  const body = await bodyOf<z.infer<typeof assistantConfirm>>(c);
  const parsed = assistantConfirm.safeParse(body);
  if (!parsed.success) {
    await attempted(c, person, 'invalid_confirm', 'assistant.refused');
    return c.json({ error: 'Confirm a proposed change first.' }, 400);
  }
  try {
    const result = await confirmProposal({ proposalId: parsed.data.proposalId, person });
    if (result.ok) return c.json(result.outcome);
    return c.json({ error: result.error, code: result.code }, result.status);
  } catch (error) {
    failed('assistant confirm', error, {});
    const body: { error: string; code: AssistantConfirmCode } = {
      error:
        'The change failed, and its outcome is unknown. Check the current state before trying again.',
      code: 'WRITE_FAILED',
    };
    return c.json(body, 502);
  }
});
async function attempted(
  c: Context<Vars>,
  person: { id: string; name: string },
  outcome: string,
  action = 'assistant.ask',
) {
  await writeAudit({
    actorId: person.id,
    actorName: `${person.name} (assistant ask)`,
    actorKind: 'person',
    action,
    target: outcome,
    detail: { outcome, ip: callerIp(c) },
  });
}
