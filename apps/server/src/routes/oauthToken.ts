// The app's half of OAuth, without a browser and without a session: it exchanges the code from the
// redirect for an access and refresh token pair, rotates the refresh token, and ends a grant
// (RFC 6749 §4.1.3 and §6, RFC 7009). Every client here is public — identified by its Client ID
// Metadata Document URL and holding no secret — so the client names itself in the form body.
import { OAUTH_SCOPES, type OAuthAccess, type OAuthTokenErrorCode } from '@routly/contract';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { clientIdProblem } from '../access/oauthClient.js';
import {
  redeemAuthorizationCode,
  revokeOAuthToken,
  rotateRefreshToken,
  type TokenPair,
} from '../access/oauthToken.js';
import { limits } from '../config/limits.js';
import { SECOND_MS } from '../config/time.js';
import { publicOrigin } from '../infra/publicOrigin.js';
import type { Vars } from './kit.js';

export const oauthToken = new Hono<Vars>();

const NO_ORIGIN = 'this install cannot name its public address: set FS_PUBLIC_URL';
const SCOPES: readonly string[] = OAUTH_SCOPES;

/// A token response is a bearer credential; RFC 6749 §5.1 asks for both headers, and no cache may
/// keep the answer to either endpoint.
oauthToken.use('*', async (c, next) => {
  c.header('cache-control', 'no-store');
  c.header('pragma', 'no-cache');
  await next();
});

const refuse = (c: Context<Vars>, error: OAuthTokenErrorCode, description: string) =>
  c.json({ error, error_description: description }, 400);

/**
 * The form body's single-valued fields, or the sentence naming a field sent more than once. RFC
 * 6749 bodies are `application/x-www-form-urlencoded`, and a repeated parameter is ambiguous: two
 * `code`s would let one check read one value and the exchange another.
 */
async function formOf(c: Context<Vars>): Promise<Record<string, string> | { error: string }> {
  const type = c.req.header('content-type') ?? '';
  if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(type)) {
    return { error: 'the body must be sent as application/x-www-form-urlencoded' };
  }
  const params = new URLSearchParams(await c.req.text().catch(() => ''));
  const fields: Record<string, string> = {};
  for (const key of new Set(params.keys())) {
    const all = params.getAll(key);
    if (all.length > 1) return { error: `${key} was sent more than once` };
    fields[key] = all[0] ?? '';
  }
  return fields;
}

/// The grant was made for one access level by the person at consent; a token request can name
/// scopes but never widen them, so the answer echoes what the grant already holds.
const answerTokens = (pair: TokenPair, access: OAuthAccess) => ({
  access_token: pair.accessToken,
  token_type: 'Bearer' as const,
  expires_in: Math.round(limits.oauth.accessLife / SECOND_MS),
  refresh_token: pair.refreshToken,
  scope: `${access} offline_access`,
});

oauthToken.post('/token', async (c) => {
  const form = await formOf(c);
  if ('error' in form) return refuse(c, 'invalid_request', form.error);
  const grantType = form.grant_type ?? '';
  if (grantType === '') return refuse(c, 'invalid_request', 'grant_type is required');
  if (grantType !== 'authorization_code' && grantType !== 'refresh_token') {
    return refuse(
      c,
      'unsupported_grant_type',
      'only authorization_code and refresh_token are supported',
    );
  }
  const clientId = form.client_id ?? '';
  if (clientId === '') return refuse(c, 'invalid_request', 'client_id is required');
  const badClient = clientIdProblem(clientId);
  if (badClient) return refuse(c, 'invalid_client', badClient);
  const asked = (form.scope ?? '').split(/\s+/).filter(Boolean);
  if (asked.some((one) => !SCOPES.includes(one))) {
    return refuse(c, 'invalid_scope', `scopes must be ${OAUTH_SCOPES.join(', ')}`);
  }
  const origin = publicOrigin(c.req.raw.headers, c.req.url);
  if (!origin) return refuse(c, 'invalid_request', NO_ORIGIN);
  /// RFC 8707: the resource is bound at authorization and checked again on exchange. Left out, it
  /// is this install's one MCP endpoint, which is what the authorization request had to name.
  const resource = form.resource || `${origin}/v1/mcp`;

  if (grantType === 'authorization_code') {
    const code = form.code ?? '';
    const redirectUri = form.redirect_uri ?? '';
    const codeVerifier = form.code_verifier ?? '';
    if (code === '') return refuse(c, 'invalid_request', 'code is required');
    if (redirectUri === '') return refuse(c, 'invalid_request', 'redirect_uri is required');
    if (codeVerifier === '') return refuse(c, 'invalid_request', 'code_verifier is required');
    const redeemed = await redeemAuthorizationCode({
      code,
      redirectUri,
      codeVerifier,
      clientId,
      resource,
    });
    if ('error' in redeemed) {
      return refuse(
        c,
        'invalid_grant',
        'the code does not belong to this client, redirect URI, resource and verifier, or it has run out or been used',
      );
    }
    return c.json(answerTokens(redeemed, redeemed.grant.access));
  }

  const refreshToken = form.refresh_token ?? '';
  if (refreshToken === '') return refuse(c, 'invalid_request', 'refresh_token is required');
  const rotated = await rotateRefreshToken({ refreshToken, clientId, resource });
  if ('error' in rotated) {
    return refuse(
      c,
      'invalid_grant',
      'the refresh token does not belong to this client, resource and live grant, or it has run out or been exchanged already',
    );
  }
  return c.json(answerTokens(rotated, rotated.grant.access));
});

oauthToken.post('/revoke', async (c) => {
  const form = await formOf(c);
  if ('error' in form) return refuse(c, 'invalid_request', form.error);
  const token = form.token ?? '';
  if (token === '') return refuse(c, 'invalid_request', 'token is required');
  const clientId = form.client_id ?? '';
  if (clientId === '') return refuse(c, 'invalid_request', 'client_id is required');
  const badClient = clientIdProblem(clientId);
  if (badClient) return refuse(c, 'invalid_client', badClient);
  /// RFC 7009: a token this install does not know, or one issued to another app, answers 200 like
  /// a revoked one, so the endpoint cannot be used to probe which tokens are live.
  await revokeOAuthToken(token, clientId);
  return c.json({ ok: true as const });
});
