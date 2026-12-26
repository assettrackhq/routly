// What happens between an app sending a person to approve a connection and the app being sent back
// with a code: the authorisation request is checked against the app's own metadata document and
// kept as a single-use pending row, then the person's answer either refuses the connection or
// creates the grant and its short-lived code. A request the app must hear about is refused through
// its redirect URI; only a client or redirect URI this install cannot trust gets a bare refusal.
import { randomBytes } from 'node:crypto';
import { OAUTH_SCOPES, type OAuthAccess } from '@routly/contract';
import { eq, lt } from 'drizzle-orm';
import { limits } from '../config/limits.js';
import { columns, db } from '../db/client.js';
import { oauthPending } from '../db/schema.js';
import { writeAudit } from '../infra/audit.js';
import { hashApiKey } from './apikey.js';
import { resolveOAuthClient } from './oauthClient.js';
import { createGrant } from './oauthGrant.js';
import { issueAuthorizationCode } from './oauthToken.js';

/** The authorisation request's parameters, straight off the query string. */
export interface AuthorizeParams {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  scope?: string;
  state?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  resource?: string;
  prompt?: string;
  response_mode?: string;
  request?: string;
  request_uri?: string;
  nonce?: string;
}

/** The app as the consent page names it: its metadata name and the host of its `client_id`. */
export interface ClientView {
  name: string;
  domain: string;
}

export type AuthorizeOutcome =
  | { refused: string }
  | { app: ClientView; redirect: string }
  | { app: ClientView; pending: string; access: OAuthAccess };

/// RFC 7636 S256: the challenge is the base64url SHA-256 of the verifier, 43 characters for a
/// 256-bit digest; nothing shorter or longer is a value any client produces.
const S256_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

/** The redirect URI with the OAuth response parameters added; the app's own query stays. */
function redirectTo(redirectUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

/** What a refused authorisation request on a trusted redirect URI carries back to the app. */
const errorRedirect = (
  redirectUri: string,
  origin: string,
  state: string | undefined,
  error: string,
  description: string,
) =>
  redirectTo(redirectUri, {
    error,
    error_description: description,
    state,
    iss: origin,
  });

/**
 * Validates an authorisation request and, when it is acceptable, stores it as a pending row bound
 * to the person who opened it. Returns the redirect the app must hear about when the client and
 * redirect URI are trusted but another parameter is not; the caller shows the consent page only
 * when a pending id comes back. `origin` is the install's public address, which is both the `iss`
 * and the prefix of the one resource a grant may be for.
 */
export async function readAuthorizeRequest(
  params: AuthorizeParams,
  context: { userId: string; origin: string; now?: Date },
): Promise<AuthorizeOutcome> {
  const clientId = params.client_id ?? '';
  if (clientId === '') return { refused: 'client_id is required' };
  const looked = await resolveOAuthClient(clientId);
  if ('error' in looked) return { refused: looked.error };
  const { client } = looked;
  const redirectUri = params.redirect_uri ?? '';
  if (redirectUri === '') return { refused: 'redirect_uri is required' };
  if (!client.redirectUris.includes(redirectUri)) {
    return { refused: 'redirect_uri is not one the app registered' };
  }
  const app: ClientView = { name: client.clientName, domain: new URL(clientId).host };
  const { origin } = context;
  /// A state past `limits.oauth.stateChars` is refused and is not echoed back into the redirect:
  /// the ceiling exists so nothing a caller chose reaches the redirect as a long payload.
  const state = params.state;
  const tooLongState = state !== undefined && state.length > limits.oauth.stateChars;
  const echoState = tooLongState ? undefined : state;
  const refuse = (error: string, description: string) => ({
    app,
    redirect: errorRedirect(redirectUri, origin, echoState, error, description),
  });

  if (!params.response_type) return refuse('invalid_request', 'response_type is required');
  if (params.response_type !== 'code') {
    return refuse('unsupported_response_type', 'only response_type=code is supported');
  }
  if (tooLongState) return refuse('invalid_request', 'state is too long');
  /// PKCE is S256 only: a missing method, `plain`, or a challenge that cannot be a SHA-256 digest
  /// is refused rather than downgraded, because a stolen code must be useless without the verifier.
  if (params.code_challenge_method !== 'S256') {
    return refuse('invalid_request', 'PKCE is required: code_challenge_method must be S256');
  }
  if (!S256_CHALLENGE.test(params.code_challenge ?? '')) {
    return refuse('invalid_request', 'code_challenge is not a PKCE S256 challenge');
  }
  const resource = `${origin}/v1/mcp`;
  if (params.resource !== resource) {
    return refuse('invalid_target', `resource must be ${resource}`);
  }
  const asked = (params.scope ?? '').split(/\s+/).filter(Boolean);
  const unknown = asked.find((one) => !(OAUTH_SCOPES as readonly string[]).includes(one));
  if (unknown !== undefined) {
    return refuse('invalid_scope', `scopes must be ${OAUTH_SCOPES.join(', ')}`);
  }
  /// Parameters only other OAuth profiles define are refused when present rather than ignored, so
  /// a client never believes this install honoured one. `prompt=consent` is what the bare flow does.
  if (params.prompt !== undefined && params.prompt !== 'consent') {
    return refuse('invalid_request', 'only prompt=consent is supported');
  }
  if (params.response_mode !== undefined && params.response_mode !== 'query') {
    return refuse('invalid_request', 'only response_mode=query is supported');
  }
  if (params.request !== undefined) {
    return refuse('request_not_supported', 'request objects are not supported');
  }
  if (params.request_uri !== undefined) {
    return refuse('request_uri_not_supported', 'request_uri is not supported');
  }
  if (params.nonce !== undefined) {
    return refuse('invalid_request', 'nonce is not supported: this is OAuth, not OpenID Connect');
  }
  const access: OAuthAccess = asked.includes('write') ? 'write' : 'read';

  const now = context.now ?? new Date();
  const pending = randomBytes(32).toString('base64url');
  /// Nothing sweeps this table: a request that opens another clears what has run out here.
  await db.delete(oauthPending).where(lt(oauthPending.expiresAt, now));
  await db.insert(oauthPending).values({
    hash: hashApiKey(pending),
    userId: context.userId,
    clientId,
    clientName: client.clientName,
    redirectUri,
    codeChallenge: params.code_challenge ?? '',
    resource,
    access,
    state: echoState ?? null,
    expiresAt: new Date(now.getTime() + limits.oauth.consentLife),
  });
  return { app, pending, access };
}

export interface ConsentActor {
  id: string;
  name: string;
  ip: string;
}

export interface ConsentAnswer {
  pending: string;
  decision: 'allow' | 'deny';
  access?: OAuthAccess;
}

export type ConsentOutcome =
  | { state: 'missing' }
  | { state: 'over-access' }
  | { state: 'over-limit'; error: string }
  | { state: 'denied'; redirect: string }
  | { state: 'allowed'; redirect: string; grantId: string };

/**
 * Answers one pending request: spends it once, for the person it names only, and either refuses
 * the connection or creates the grant and its 60-second code. One transaction, so a spent row
 * never sits beside a half-made grant, and the audit row naming the person and the app is written
 * with the deed itself.
 */
export async function answerConsent(
  answer: ConsentAnswer,
  actor: ConsentActor,
  origin: string,
): Promise<ConsentOutcome> {
  const hash = hashApiKey(answer.pending);
  const now = new Date();
  return db.transaction(async (): Promise<ConsentOutcome> => {
    const row = (
      await db
        .select(columns(oauthPending))
        .from(oauthPending)
        .where(eq(oauthPending.hash, hash))
        .for('update')
    )[0];
    if (!row || row.usedAt || row.expiresAt <= now || row.userId !== actor.id) {
      return { state: 'missing' };
    }
    const spend = () =>
      db.update(oauthPending).set({ usedAt: now }).where(eq(oauthPending.hash, hash));
    const audit = (action: 'oauth.allow' | 'oauth.deny', target: string, detail: object) =>
      writeAudit({
        actorId: actor.id,
        actorName: actor.name,
        action,
        target,
        detail: {
          app: row.clientName,
          clientId: row.clientId,
          resource: row.resource,
          ...detail,
        },
        ip: actor.ip,
      });

    if (answer.decision === 'deny') {
      await spend();
      await audit('oauth.deny', row.clientId, {});
      return {
        state: 'denied',
        redirect: errorRedirect(
          row.redirectUri,
          origin,
          row.state ?? undefined,
          'access_denied',
          'the person refused the connection',
        ),
      };
    }

    const chosen: OAuthAccess = answer.access ?? 'read';
    if (chosen === 'write' && row.access !== 'write') return { state: 'over-access' };
    const made = await createGrant(
      { id: actor.id },
      {
        client: { id: row.clientId, name: row.clientName },
        resource: row.resource,
        access: chosen,
      },
    );
    if ('error' in made) return { state: 'over-limit', error: made.error };
    const code = await issueAuthorizationCode({
      grantId: made.grant.id,
      redirectUri: row.redirectUri,
      codeChallenge: row.codeChallenge,
    });
    /// A grant created in this transaction is live, so a refusal here cannot be the grant.
    if ('error' in code) throw new Error('a fresh grant refused a code');
    await spend();
    await audit('oauth.allow', made.grant.id, { access: chosen });
    return {
      state: 'allowed',
      grantId: made.grant.id,
      redirect: redirectTo(row.redirectUri, {
        code: code.code,
        state: row.state ?? undefined,
        iss: origin,
      }),
    };
  });
}
