// Reviewed writes: the model's unconfirmed write call becomes a stored, signed proposal; only the
// console's confirmation route, after re-reading the person's live role, runs it through the same
// guarded MCP tool and handler a key would use.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type {
  AssistantConfirmCode,
  AssistantOutcome,
  AssistantProposal,
  AssistantProposalTarget,
  Measurement,
  Role,
} from '@routly/contract';
import { z } from 'zod';
import { limits } from '../config/limits.js';
import { withOrg } from '../db/org.js';
import { personNow } from '../domain/core/index.js';
import { readSettings } from '../domain/settings/index.js';
import { writeAudit } from '../infra/audit.js';
import { failed } from '../infra/log.js';
import { state } from '../ports/index.js';
import {
  assistantAllowed,
  assistantProposes,
  type Caller,
  type PersonCaller,
  type ProposalTurn,
} from './caller.js';
import { SERVED } from './handlers.js';
import { measurementFor } from './measure.js';
import { newProposalId, readProposalId } from './proposalId.js';
import { proposalSummary, proposalTargets } from './proposalText.js';
import { createFleetMcpServer } from './server.js';
import { type Answer, fail, ok } from './wire.js';

const PREFIX = 'assistant:proposal:';
const USED = 'assistant:proposal-used:';
const storedKey = (orgId: string, id: string) => `${PREFIX}${orgId}:${id}`;
const usedKey = (orgId: string, id: string) => `${USED}${orgId}:${id}`;

type StoredProposal = {
  id: string;
  tool: string;
  title: string;
  summary: string;
  targets: AssistantProposalTarget[];
  args: Record<string, unknown>;
  measurement: Measurement;
  personId: string;
  orgId: string;
  role: Role;
  expiresAt: number;
};

async function refuse(
  person: { id: string; name: string },
  code: string,
  meta: { tool?: string; proposal?: string } = {},
) {
  await writeAudit({
    actorId: person.id,
    actorName: `${person.name} (assistant)`,
    actorKind: 'person',
    action: 'assistant.refuse',
    target: meta.tool ?? '',
    detail: {
      outcome: code,
      ...(meta.tool ? { tool: meta.tool } : {}),
      ...(meta.proposal ? { proposal: meta.proposal } : {}),
    },
  });
}

export type ProposalTurnWithList = ProposalTurn & { proposals: AssistantProposal[] };

/// One question's proposals, collected as the model asks for writes and shown with its answer.
export function createProposalTurn(): ProposalTurnWithList {
  const proposals: AssistantProposal[] = [];
  return {
    proposals,
    async propose(tool, title, asked, caller: Caller): Promise<Answer> {
      const owner = caller.person;
      const spec = SERVED.find((one) => one.name === tool);
      if (!owner || !spec || !assistantProposes(spec, owner))
        return fail(
          'not_allowed',
          'this assistant may not propose that change',
          'Ask about the fleet within your role.',
        );
      return await withOrg(owner.orgId, async () => {
        if (proposals.length >= limits.assistant.proposalsMost) {
          await refuse(owner, 'proposals_limit', { tool });
          return fail(
            'too_many_proposals',
            'this answer cannot propose another change',
            'Confirm or discard the changes already proposed, then ask again.',
          );
        }
        /// Only JSON survives to the confirmation, and a dry run has no meaning once stored.
        const args: Record<string, unknown> = JSON.parse(
          JSON.stringify({ ...asked, dryRun: undefined }),
        );
        const measurement = await measurementFor(caller);
        const targets = await proposalTargets(tool, args);
        const summary = proposalSummary(title, targets, args);
        const expiresAt = Math.ceil((Date.now() + limits.assistant.proposalTtl) / 1000) * 1000;
        const id = newProposalId(expiresAt);
        const record: StoredProposal = {
          id,
          tool,
          title,
          summary,
          targets,
          args,
          measurement,
          personId: owner.id,
          orgId: owner.orgId,
          role: owner.role,
          expiresAt,
        };
        await state().set(storedKey(owner.orgId, id), record, expiresAt - Date.now());
        const shown: AssistantProposal = {
          id,
          tool,
          title,
          summary,
          targets,
          expiresAt: new Date(expiresAt).toISOString(),
        };
        proposals.push(shown);
        await writeAudit({
          actorId: owner.id,
          actorName: `${owner.name} (assistant)`,
          actorKind: 'person',
          action: 'assistant.propose',
          target: tool,
          detail: { proposal: id, tool, targets: targets.length },
        });
        return ok(
          `Proposed change: ${summary} Nothing was changed; the person must confirm it in the console before it runs.`,
          { proposed: true, proposalId: id, title, summary, expiresAt: shown.expiresAt },
        );
      });
    },
  };
}

type ConfirmFailureStatus = 403 | 404 | 409 | 410 | 502;
export type ConfirmResult =
  | { ok: true; outcome: AssistantOutcome }
  | { ok: false; status: ConfirmFailureStatus; error: string; code: AssistantConfirmCode };

async function confirmInOrg(proposalId: string, askedBy: PersonCaller): Promise<ConfirmResult> {
  const refused = (
    status: ConfirmFailureStatus,
    code: AssistantConfirmCode,
    error: string,
    meta: { tool?: string; proposal?: string } = {},
  ) => refuse(askedBy, code, meta).then(() => ({ ok: false as const, status, error, code }));
  if (!(await readSettings()).assistantEnabled)
    return refused(409, 'THE_ASSISTANT_IS_OFF', 'The assistant is off. Nothing was changed.');
  const ident = readProposalId(proposalId);
  if (!ident)
    return refused(
      404,
      'UNKNOWN_PROPOSAL',
      'This change is not one the assistant proposed here. Nothing was changed.',
    );
  const now = Date.now();
  if (now >= ident.expiresAt)
    return refused(
      410,
      'PROPOSAL_STALE',
      'This change has expired. Ask the assistant again. Nothing was changed.',
    );
  const record = await state().get<StoredProposal>(storedKey(askedBy.orgId, proposalId));
  if (!record)
    return refused(
      404,
      'UNKNOWN_PROPOSAL',
      'This change is not one the assistant proposed here. Nothing was changed.',
    );
  const current = await personNow(askedBy.id);
  if (!current)
    return refused(403, 'NOT_ALLOWED', 'Your account or role changed. Nothing was changed.', {
      tool: record.tool,
      proposal: proposalId,
    });
  const live: PersonCaller = {
    id: current.id,
    name: current.name,
    role: current.role,
    orgId: askedBy.orgId,
  };
  const spec = SERVED.find((one) => one.name === record.tool);
  if (
    record.personId !== live.id ||
    record.orgId !== live.orgId ||
    record.role !== live.role ||
    !spec ||
    !spec.writes ||
    !assistantAllowed(spec, live, true)
  )
    return refused(403, 'NOT_ALLOWED', 'Your account or role changed. Nothing was changed.', {
      tool: record.tool,
      proposal: proposalId,
    });
  const usedTtl = Math.max(60_000, ident.expiresAt - now + 60_000);
  if (!(await state().add(usedKey(live.orgId, proposalId), true, usedTtl)))
    return refused(409, 'PROPOSAL_USED', 'This change was already confirmed. Nothing was changed.');
  let answer: Answer;
  try {
    answer = await runConfirmed(record, live);
  } catch (err) {
    failed('assistant confirm', err, {});
    await refuse(live, 'WRITE_FAILED', { tool: record.tool, proposal: proposalId });
    return {
      ok: false,
      status: 502,
      error:
        'The change failed, and its outcome is unknown. Check the current state before trying again.',
      code: 'WRITE_FAILED',
    };
  }
  if (answer.isError) {
    const internal = answer.structuredContent?.code === 'internal';
    const code: AssistantConfirmCode = internal ? 'WRITE_FAILED' : 'WRITE_REFUSED';
    await writeAudit({
      actorId: live.id,
      actorName: `${live.name} (assistant)`,
      actorKind: 'person',
      action: 'assistant.confirm',
      target: record.tool,
      detail: { proposal: proposalId, tool: record.tool, outcome: 'refused' },
    });
    return {
      ok: false,
      status: internal ? 502 : 409,
      error: internal
        ? 'The change failed. Nothing was changed.'
        : 'The change was refused. Nothing was changed.',
      code,
    };
  }
  const base =
    answer.content
      .filter((part) => typeof part.text === 'string')
      .map((part) => part.text)
      .join(' ')
      .trim() || 'Done. The change was made.';
  const details = shareShown(record.tool, answer.structuredContent);
  const text = details ? `${base}\n${details}` : base;
  /// The write has already committed: an audit failure is logged and the outcome still answers, so
  /// the person is never told nothing changed when it did.
  try {
    await writeAudit({
      actorId: live.id,
      actorName: `${live.name} (assistant)`,
      actorKind: 'person',
      action: 'assistant.confirm',
      target: record.tool,
      detail: { proposal: proposalId, tool: record.tool, outcome: 'confirmed' },
    });
  } catch (err) {
    failed('assistant confirm audit', err, { tool: record.tool, proposal: proposalId });
  }
  return {
    ok: true,
    outcome: {
      proposalId,
      tool: record.tool,
      title: record.title,
      summary: record.summary,
      text,
    },
  };
}

/// The link and its one-time password come from `share_clip`'s structured answer and go only to
/// the confirming person: never into the proposal, the provider conversation or an audit row.
function shareShown(tool: string, structured: Record<string, unknown> | undefined): string {
  if (tool !== 'share_clip' || !structured) return '';
  const url = typeof structured.url === 'string' ? structured.url : '';
  const hint = typeof structured.hint === 'string' ? structured.hint : '';
  const password = typeof structured.password === 'string' ? structured.password : '';
  return [url ? `Link: ${url}` : '', hint, password ? `Password: ${password}` : '']
    .filter(Boolean)
    .join('\n');
}

async function runConfirmed(record: StoredProposal, live: PersonCaller): Promise<Answer> {
  const server = createFleetMcpServer({
    key: null,
    person: live,
    confirmed: true,
    measurement: record.measurement,
  });
  const client = new Client({ name: 'routly-console-confirm', version: '1.0.0' });
  const [toClient, toServer] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(toServer), client.connect(toClient)]);
  try {
    const result = await client.callTool({ name: record.tool, arguments: record.args });
    const parsed = z.record(z.string(), z.unknown()).safeParse(result.structuredContent);
    const structured = parsed.success ? parsed.data : undefined;
    const content = Array.isArray(result.content)
      ? result.content
          .filter(
            (part): part is { type: 'text'; text: string } =>
              typeof part === 'object' &&
              part !== null &&
              'type' in part &&
              part.type === 'text' &&
              'text' in part &&
              typeof part.text === 'string',
          )
          .map((part) => ({ type: 'text' as const, text: part.text }))
      : [];
    return {
      content,
      ...(structured ? { structuredContent: structured } : {}),
      ...(result.isError ? { isError: true } : {}),
    };
  } finally {
    await Promise.allSettled([client.close(), server.close()]);
  }
}

/// Confirm one proposal as the signed-in person, re-reading their live role first.
export function confirmProposal(input: {
  proposalId: string;
  person: PersonCaller;
}): Promise<ConfirmResult> {
  return withOrg(input.person.orgId, () => confirmInOrg(input.proposalId, input.person));
}
