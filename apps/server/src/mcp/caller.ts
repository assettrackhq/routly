// Whoever is calling the MCP server and what they may do: an API key, an OAuth grant a chat app
// speaks through, or a person at a terminal. The guard in front of every tool lives here too.
import type { OAuthAccess } from '@routly/contract';
import { actionsOf, KEY_ACTIONS, keyMay, keyState, needsRole } from '../access/apikey.js';
import { type Action, can, type Role } from '../access/rbac.js';
import type { ApiKey } from '../db/schema.js';
import type { Actor } from '../domain/core/index.js';
import { writeAudit } from '../infra/audit.js';
import type { AssistantPerson } from '../ports/assistant.js';
import { type Answer, fail, redact } from './wire.js';

/// A connected app speaking over OAuth: the grant names the person it acts for and the access they
/// approved at consent, and the role is theirs as it stands at this call, read fresh by the bearer
/// lookup, so a demotion or a removal bites on the next call.
export interface GrantCaller {
  /// The grant row, which the audit and the idempotency receipts name where a key's id stands.
  id: string;
  /// The person who connected the app: the deed is theirs, and their units are what it reads.
  userId: string;
  /// `read` or `write`: what the person approved at consent. A read-only grant may only call reads.
  access: OAuthAccess;
  /// The person's role as it stands at this call, read fresh with the bearer: a demotion or a
  /// removal bites on the next call.
  role: Role;
  /// The app's own name from its metadata document, as the audit log names it.
  clientName: string;
}

/// Whoever is calling. A key, a connected app's grant, or a person at a terminal through
/// `routly mcp`, which is why the handler is handed a caller rather than reading a request.
export interface PersonCaller extends AssistantPerson {
  /// The server reads this person's role in this organisation before every call, not just on sign-in.
  orgId: string;
}

/// An assistant question's proposals: an unconfirmed write from the model becomes a stored proposal
/// for the person to confirm, never a call to the write handler.
export interface ProposalTurn {
  propose(
    tool: string,
    title: string,
    asked: Record<string, unknown>,
    caller: Caller,
  ): Promise<Answer>;
}

export interface Caller {
  key: ApiKey | null;
  person?: PersonCaller;
  /// Present only on the in-process assistant server: turns a write tool call into a proposal.
  assistantTurn?: ProposalTurn;
  /// Set only by the console's confirmation route, after the person pressed the button: the
  /// guard lets that one write through when its action is in KEY_ACTIONS and the role holds it.
  confirmed?: boolean;
  /// Set when an OAuth access token at `/v1/mcp` opened a live grant.
  grant?: GrantCaller | null;
  /// Set when a token arrived but named no live key, which is a different mistake from sending none.
  unresolved?: 'revoked' | 'unknown' | null;
  /// What the call came through, as the client named itself: `claude-code/2.1`, `routly-cli/0.2.2
  /// (codex)`. Said by the caller and not proven, so it goes in the audit beside the key, never
  /// instead of it.
  client?: string;
  /// This endpoint's protected resource metadata address as the request reached it, named by
  /// every Bearer challenge a refusal carries. Absent on stdio, which is no HTTP endpoint.
  metadata?: string | null;
}

/// A client's own words arrive in a header or a handshake: one printable line, cut to a length an
/// audit row can carry.
const CLIENT_MOST = 120;

export function clientName(raw: string | undefined | null): string | undefined {
  const line = redact((raw ?? '').replace(/[^\x20-\x7e]/g, ''))
    .trim()
    .slice(0, CLIENT_MOST);
  return line || undefined;
}

/// The `_meta` key a tool refusal carries so a client is told to authenticate again or widen its
/// scope: the challenge the HTTP layer sends, kept inside the tool result for clients that read the
/// body rather than the header.
export const WWW_AUTHENTICATE = 'mcp/www_authenticate';

/// RFC 6750's Bearer challenge naming this resource's metadata document (RFC 9728): what failed,
/// what it means, the scope a too-narrow token lacks, and where to authorize again.
export function bearerChallenge(
  metadata: string | null | undefined,
  fields: { error: string; error_description: string; scope?: string },
): string {
  const parts = [
    `error="${fields.error}"`,
    ...(fields.scope ? [`scope="${fields.scope}"`] : []),
    `error_description="${fields.error_description}"`,
    ...(metadata ? [`resource_metadata="${metadata}"`] : []),
  ];
  return `Bearer ${parts.join(', ')}`;
}

/// The RFC 6750 error a challenge names. `insufficient_scope` is the refusal a step-up fixes and
/// the one answered 403; every other error is a 401.
export const challengeError = (challenge: string): string | undefined =>
  /^Bearer error="([a-z_]+)"/.exec(challenge)?.[1];

export const isAgent = (caller: Caller): boolean =>
  Boolean(caller.key ?? caller.grant ?? caller.person);

export const ownerOf = (caller: Caller): string | undefined =>
  caller.key?.ownerUserId ?? caller.grant?.userId ?? caller.person?.id;

/// The role an agent carries at this call: its owner's role as it stands now.
export const agentRole = (caller: Caller): Role | undefined =>
  caller.key?.role ?? caller.grant?.role ?? undefined;

/// The id a receipt or a log names an agent by; `local` for a caller that is neither key nor app.
export const agentId = (caller: Caller): string => caller.key?.id ?? caller.grant?.id ?? 'local';

export const agentMay = (caller: Caller, action: Action): boolean => {
  if (caller.key) return keyMay(caller.key, action);
  if (caller.grant) return appMay(caller.grant, action);
  return true;
};

/// The ceiling an app reaches: the same actions a key may, never wider than the person's role now.
const appMay = (grant: GrantCaller, action: Action): boolean =>
  KEY_ACTIONS.includes(action) && can(grant.role, action);

/// How the audit log names an agent: a key by its name, an app by its own name with "(app)".
const appName = (grant: GrantCaller): string => `${grant.clientName || 'app'} (app)`;

/**
 * Who an agent is, as the audit log and the domain both need it. Neither a key nor a grant has a
 * user row of its own, so the id stays null and the name says what it was: an audit line reading
 * "Nightly digest (key)" or "ChatGPT (app)" is the one thing somebody looking at a changed card
 * wants to know.
 */
export const actorOf = (caller: Caller): Actor => ({
  id: caller.person?.id ?? null,
  name: caller.key ? `${caller.key.name} (key)` : agentName(caller),
});

/// The agent's own name, as the audit page lists it next to the people. Text a person reads
/// elsewhere (a comment, a saved report) says "(key)" instead, because there it stands alone.
export const agentName = (caller: Caller): string =>
  caller.key?.name ??
  (caller.grant
    ? appName(caller.grant)
    : caller.person
      ? `${caller.person.name} (assistant)`
      : 'mcp');

/// An audit row naming the key or the grant rather than the token: a tool call is a deed like any
/// other.
export async function audited(
  caller: Caller,
  action: string,
  target: string,
  detail: Record<string, unknown>,
) {
  await writeAudit({
    actorId: caller.person?.id ?? null,
    actorName: agentName(caller),
    actorKind: caller.person ? 'person' : 'agent',
    action,
    target,
    detail: {
      ...detail,
      ...(caller.key ? { keyId: caller.key.id } : {}),
      ...(caller.key?.ownerUserId ? { owner: caller.key.ownerUserId } : {}),
      ...(caller.grant ? { grantId: caller.grant.id, owner: caller.grant.userId } : {}),
      ...(caller.person ? { person: caller.person.id } : {}),
      ...(caller.client ? { client: caller.client } : {}),
    },
  });
}

/**
 * The scope check, run before every tool and no later. A tool whose action is null is a read every
 * role may do — but a key or a connected app is still needed, because the endpoint is only
 * reachable with one. `writes` is the tool's own flag: a read-only grant may only call reads.
 */
export function guard(
  action: Action | null,
  caller: Caller,
  writes = false,
  tool = '',
): Answer | null {
  if (caller.key) return guardKey(action, caller.key);
  if (caller.person) return guardPerson(action, writes, tool, caller.person, !!caller.confirmed);
  if (caller.grant) return guardGrant(action, writes, caller.grant, caller.metadata ?? null);
  if (caller.unresolved === 'revoked') return revoked();
  if (caller.unresolved === 'unknown') {
    return fail(
      'unknown_key',
      'this key is not known here',
      'Check the token was copied whole, and that it was minted on this install. Make one in the console under Account → API keys.',
    );
  }
  return signIn(caller.metadata ?? null);
}

/// The refusal a client without a credential gets: an answer a model can act on, and — where an
/// HTTP endpoint can name its metadata — the challenge in `_meta["mcp/www_authenticate"]` that
/// makes a chat app offer to connect. The route lifts the same challenge to HTTP 401 with the
/// `WWW-Authenticate` header the MCP authorization rules ask for. stdio has no such address.
///
/// RFC 6750 §3.1: a request that presented no credential is not told an error code or error
/// description — nothing was wrong with a token, there was none — only where to find the
/// metadata document that says how to get one and which scopes it lists.
function signIn(metadata: string | null): Answer {
  const answer = fail(
    'no_key',
    'this endpoint needs an API key or a connected app',
    'Send an API key as `Authorization: Bearer fsk_…`, or connect an app through the OAuth metadata document this endpoint names. Make a key in the console under Account → API keys.',
  );
  if (!metadata) return answer;
  return { ...answer, _meta: { [WWW_AUTHENTICATE]: [`Bearer resource_metadata="${metadata}"`] } };
}

const ASSISTANT_DENIED = new Set<string>(['audit.read', 'deployment.read', 'users.read']);
export const NOT_FOR_PROVIDER = new Set(
  'list_people get_settings show_player media_resources get_event list_trips list_events get_trip_thread list_commands list_alerts list_saved_reports read_device_log'.split(
    ' ',
  ),
);
/// What the assistant may put in front of the person as a change to confirm: a write tool whose
/// action is in KEY_ACTIONS and that the person's role holds. Offering one runs nothing; the
/// write waits for the person's confirmation.
export function assistantProposes(
  tool: { name: string; action: Action | null; writes: boolean },
  person: PersonCaller,
) {
  const action = tool.action;
  return (
    tool.writes &&
    action !== null &&
    KEY_ACTIONS.includes(action) &&
    !NOT_FOR_PROVIDER.has(tool.name) &&
    !ASSISTANT_DENIED.has(action) &&
    can(person.role, action)
  );
}

/// Whether a person's assistant may call a tool at all. A write is allowed only with `confirmed`,
/// which only the confirmation route sets after the person pressed the button.
export function assistantAllowed(
  tool: { name: string; action: Action | null; writes: boolean },
  person: PersonCaller,
  confirmed = false,
) {
  if (tool.writes) return confirmed && assistantProposes(tool, person);
  const action = tool.action;
  return (
    !NOT_FOR_PROVIDER.has(tool.name) &&
    !(action && ASSISTANT_DENIED.has(action)) &&
    (!action || can(person.role, action))
  );
}

function guardPerson(
  action: Action | null,
  writes: boolean,
  name: string,
  person: PersonCaller,
  confirmed: boolean,
): Answer | null {
  if (assistantAllowed({ name, action, writes }, person, confirmed)) return null;
  return fail(
    'not_allowed',
    'this assistant may not use that tool',
    'Ask a fleet question within your role. Private people and audit data stay out of reach, and a change is proposed for you to confirm.',
  );
}

/// A key's own state and set, checked before its role: a dead key is told so, not "not allowed".
function guardKey(action: Action | null, key: ApiKey): Answer | null {
  const state = keyState(key);
  if (state === 'revoked') return revoked();
  if (state === 'expired') {
    return fail(
      'expired',
      `this key expired on ${key.expiresAt?.toISOString().slice(0, 10)}`,
      'Make a new one under Account → API keys. Retrying with this one will not work.',
    );
  }
  if (action && !keyMay(key, action)) {
    return fail('not_allowed', `this key may not ${action}`, whyNot(key, action));
  }
  return null;
}

/// An app acts with its person's role as it stands now, inside the key ceiling, and only as far as
/// the access approved at consent. The role is a wall no new token moves, so it is checked first;
/// a read-only app calling a write is the one refusal a step-up can fix, and it carries the
/// challenge that says so.
function guardGrant(
  action: Action | null,
  writes: boolean,
  grant: GrantCaller,
  metadata: string | null,
): Answer | null {
  if (action && !appMay(grant, action)) {
    return fail('not_allowed', `this app may not ${action}`, whyNotApp(grant, action));
  }
  if (writes && grant.access !== 'write') return readOnly(metadata);
  return null;
}

const revoked = () =>
  fail('not_allowed', 'this key is revoked', 'Make a new one under Account → API keys.');

/// The refusal a step-up authorization fixes: the app holds a live token with the person's role
/// behind it, and only the access approved at consent is too narrow. Carries
/// `_meta["mcp/www_authenticate"]` so a chat app offers to reconnect the app with the write scope,
/// and the route lifts the same challenge to the HTTP 403 the MCP authorization rules ask for.
function readOnly(metadata: string | null): Answer {
  const description =
    'this app was connected with read-only access; writing needs the write scope. Reconnect the app and allow change.';
  const challenge = bearerChallenge(metadata, {
    error: 'insufficient_scope',
    scope: 'write',
    error_description: description,
  });
  return {
    ...fail('insufficient_scope', 'this app was connected with read-only access', description),
    _meta: { [WWW_AUTHENTICATE]: [challenge] },
  };
}

/// Which of the three questions said no, because an agent that is told only "not allowed" retries.
function whyNot(key: ApiKey, action: Action): string {
  if (!KEY_ACTIONS.includes(action)) {
    return `No key may ${action}, whatever its role: it is reserved for a person signed in to the console.`;
  }
  if (!can(key.role, action)) {
    return `Its owner's role is ${key.role}; ${action} wants ${needsRole(action)}. A key acts with its owner's role, so a person with that role has to make the key; retrying will not help.`;
  }
  return `Its role allows ${action} but the key was not given it. It carries ${actionsOf(key).join(', ') || 'nothing'}. Mint a key that includes ${action}.`;
}

function whyNotApp(grant: GrantCaller, action: Action): string {
  if (!KEY_ACTIONS.includes(action)) {
    return `No app or key may ${action}, whatever the person's role: it is reserved for a person signed in to the console.`;
  }
  return `The person who connected this app has role ${grant.role}; ${action} wants ${needsRole(action)}. The app acts with their role as it stands now, so retrying will not help.`;
}
