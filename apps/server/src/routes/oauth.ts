// The browser's half of OAuth: a signed-in person is shown what an app asks for at the consent
// page, then the app is sent back with a code or the refusal. The code is exchanged at the token
// endpoint, which is a later route; nothing here hands out an access token.
import { type OAuthAccess, oauthConsentDecision } from '@routly/contract';
import type { Context } from 'hono';
import { Hono } from 'hono';
import {
  type AuthorizeParams,
  answerConsent,
  readAuthorizeRequest,
} from '../access/oauthConsent.js';
import { readSettings } from '../domain/settings/index.js';
import { callerIp } from '../infra/audit.js';
import { publicOrigin } from '../infra/publicOrigin.js';
import { bodyOf, signedIn, type Vars } from './kit.js';

const NO_ORIGIN = 'this install cannot name its public address: set FS_PUBLIC_URL';
const SUPPORT = { error: 'a support session cannot connect apps' };
const SPENT = { error: 'no such request: it may have expired or been used' };

/// Every parameter the authorization endpoint reads, including the standard ones this install
/// refuses rather than ignores. A parameter sent twice is ambiguous — two `redirect_uri`s would let
/// one side trust one value and the browser see another — so it is refused before anything is read.
const PARAMS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'scope',
  'state',
  'code_challenge',
  'code_challenge_method',
  'resource',
  'prompt',
  'response_mode',
  'request',
  'request_uri',
  'nonce',
] as const;

/** The query string as the authorisation request, or the sentence naming a repeated parameter. */
function requestParams(c: Context<Vars>): AuthorizeParams | { error: string } {
  const params: AuthorizeParams = {};
  for (const key of PARAMS) {
    const all = c.req.queries(key);
    if (!all || all.length === 0) continue;
    if (all.length > 1) return { error: `${key} was sent more than once` };
    const value = all[0];
    if (value !== undefined) params[key] = value;
  }
  return params;
}

export const oauth = new Hono<Vars>();

/// A consent answer names an app's redirect URI and carries a single-use code, so no cache may keep
/// it, and no page — the console's consent screen included — may frame it.
oauth.use('*', async (c, next) => {
  c.header('cache-control', 'no-store');
  c.header('x-frame-options', 'DENY');
  c.header('content-security-policy', "frame-ancestors 'none'");
  await next();
});

oauth.get('/request', signedIn, async (c) => {
  const origin = publicOrigin(c.req.raw.headers, c.req.url);
  if (!origin) return c.json({ error: NO_ORIGIN }, 400);
  const params = requestParams(c);
  if ('error' in params) return c.json(params, 400);
  const me = c.get('user')!;
  const outcome = await readAuthorizeRequest(params, { userId: me.id, origin });
  if ('refused' in outcome) return c.json({ error: outcome.refused }, 400);
  const fleet = (await readSettings()).fleetName;
  if ('redirect' in outcome) {
    return c.json({
      pending: null,
      redirect: outcome.redirect,
      app: outcome.app,
      fleet,
      choices: null,
    });
  }
  const choices: OAuthAccess[] = outcome.access === 'write' ? ['read', 'write'] : ['read'];
  return c.json({
    pending: outcome.pending,
    redirect: null,
    app: outcome.app,
    fleet,
    choices,
  });
});

oauth.post('/consent', signedIn, async (c) => {
  const origin = publicOrigin(c.req.raw.headers, c.req.url);
  if (!origin) return c.json({ error: NO_ORIGIN }, 400);
  const parsed = oauthConsentDecision.safeParse(await bodyOf<object>(c));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'invalid consent answer' }, 400);
  }
  /// A grant made in a session opened for someone else would outlive that session and act as the
  /// person, as a key minted there would. Refusing is harmless, so only approving is refused.
  if (parsed.data.decision === 'allow' && c.get('actingFor')) return c.json(SUPPORT, 403);
  const me = c.get('user')!;
  const outcome = await answerConsent(
    parsed.data,
    { id: me.id, name: me.name, ip: callerIp(c) },
    origin,
  );
  if (outcome.state === 'missing') return c.json(SPENT, 404);
  if (outcome.state === 'over-access') {
    return c.json({ error: 'the app did not ask to change anything' }, 409);
  }
  if (outcome.state === 'over-limit') return c.json({ error: outcome.error }, 409);
  return c.json({ redirect: outcome.redirect });
});
