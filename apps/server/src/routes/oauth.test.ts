// The browser's half of a connection, end to end through the app: a chat app's request is checked
// against its metadata document and kept as a single-use pending row, then the signed-in person's
// answer either connects the app with a short-lived code or refuses it. Everything the app must
// hear about is sent back on its own redirect URI; an untrusted client or redirect answers 400.
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { expect, it } from 'vitest';
import type { Vars } from './kit.js';

const { deps } = await import('../ports/index.js');
const { db } = await import('../db/client.js');
const { audit, oauthClient, oauthCode, oauthGrant, oauthPending, oauthToken, user } = await import(
  '../db/schema.js'
);
const { hashPassword } = await import('../auth/password.js');
const { pkceChallenge, redeemAuthorizationCode, resolveOAuthAccess } = await import(
  '../access/oauthToken.js'
);
const { limits } = await import('../config/limits.js');
const { buildApp } = await import('../app.js');
const { hashApiKey } = await import('../access/apikey.js');

const app = buildApp(deps());
const PASSWORD = 'correct horse battery staple';

const ORIGIN = 'https://localhost:5181';
const LOCAL = { host: 'localhost:5181', 'x-forwarded-proto': 'https' };
const CLIENT_ID = 'https://chat.example.com/client.json';
const REDIRECT = 'https://chat.example.com/cb';
const RESOURCE = `${ORIGIN}/v1/mcp`;
const VERIFIER = 'a-verifier-long-enough-for-pkce-0123456789abcdefghij';
const CHALLENGE = pkceChallenge(VERIFIER);

await db.insert(oauthClient).values({
  clientId: CLIENT_ID,
  clientName: 'Example Chat',
  redirectUris: [REDIRECT],
});

let seq = 0;
async function signedIn(
  role: 'owner' | 'viewer' = 'owner',
): Promise<{ id: string; cookie: string }> {
  seq += 1;
  const id = `u-chat-${seq}`;
  const email = `${id}@example.com`;
  await db
    .insert(user)
    .values({ id, email, name: `Person ${seq}`, role, passwordHash: await hashPassword(PASSWORD) });
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  expect(res.status).toBe(200);
  return { id, cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] as string };
}

function queryOf(overrides: Record<string, string | undefined> = {}): string {
  const values: Record<string, string | undefined> = {
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    scope: 'read offline_access',
    state: 'state-123',
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    resource: RESOURCE,
    ...overrides,
  };
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) params.set(key, value);
  }
  return params.toString();
}

const ask = (overrides: Record<string, string | undefined>, cookie?: string) =>
  app.request(`/v1/oauth/request?${queryOf(overrides)}`, {
    headers: { ...LOCAL, ...(cookie ? { cookie } : {}) },
  });

const answer = (body: unknown, cookie: string, extra: Record<string, string> = {}) =>
  app.request('/v1/oauth/consent', {
    method: 'POST',
    headers: {
      ...LOCAL,
      'content-type': 'application/json',
      cookie,
      ...extra,
    },
    body: JSON.stringify(body),
  });

function expectNoStore(res: Response) {
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('x-frame-options')).toBe('DENY');
  expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
}

it('asks the person to approve an app, then connects it with a single-use code', async () => {
  const me = await signedIn();
  const asked = await ask({}, me.cookie);
  expect(asked.status).toBe(200);
  expectNoStore(asked);
  const body = (await asked.json()) as {
    pending: string;
    redirect: null;
    app: { name: string; domain: string };
    fleet: string;
    choices: string[];
  };
  expect(body.redirect).toBeNull();
  expect(body.app).toEqual({ name: 'Example Chat', domain: 'chat.example.com' });
  expect(body.fleet).toEqual(expect.any(String));
  expect(body.choices).toEqual(['read']);
  expect(body.pending).toMatch(/^[A-Za-z0-9_-]{43}$/);

  /// The pending id is a secret the page holds: the row keeps only its SHA-256.
  const [pending] = await db
    .select()
    .from(oauthPending)
    .where(eq(oauthPending.hash, hashApiKey(body.pending)));
  expect(pending).toMatchObject({
    userId: me.id,
    clientId: CLIENT_ID,
    clientName: 'Example Chat',
    redirectUri: REDIRECT,
    resource: RESOURCE,
    access: 'read',
    state: 'state-123',
    usedAt: null,
  });
  expect(pending?.expiresAt.getTime()).toBeGreaterThan(Date.now());
  expect(JSON.stringify(pending)).not.toContain(body.pending);

  const decided = await answer(
    { pending: body.pending, decision: 'allow', access: 'read' },
    me.cookie,
  );
  expect(decided.status).toBe(200);
  expectNoStore(decided);
  const { redirect } = (await decided.json()) as { redirect: string };
  const back = new URL(redirect);
  expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
  expect(back.searchParams.get('state')).toBe('state-123');
  expect(back.searchParams.get('iss')).toBe(ORIGIN);
  const code = back.searchParams.get('code') ?? '';
  expect(code.startsWith('fsoc_')).toBe(true);

  const [grant] = await db.select().from(oauthGrant).where(eq(oauthGrant.userId, me.id));
  expect(grant).toMatchObject({
    clientId: CLIENT_ID,
    clientName: 'Example Chat',
    resource: RESOURCE,
    access: 'read',
    revokedAt: null,
  });
  const [spent] = await db
    .select()
    .from(oauthPending)
    .where(eq(oauthPending.hash, hashApiKey(body.pending)));
  expect(spent?.usedAt).toBeInstanceOf(Date);

  /// The audit row names the person and the app, and the target is the grant it created.
  const rows = await db
    .select()
    .from(audit)
    .where(and(eq(audit.actorId, me.id), eq(audit.action, 'oauth.allow')));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ action: 'oauth.allow', target: grant?.id });
  expect(rows[0]?.detail).toMatchObject({
    app: 'Example Chat',
    clientId: CLIENT_ID,
    resource: RESOURCE,
    access: 'read',
  });

  /// The code works for exactly this redirect, client, resource and PKCE verifier.
  const redeemed = await redeemAuthorizationCode({
    code,
    redirectUri: REDIRECT,
    codeVerifier: VERIFIER,
    clientId: CLIENT_ID,
    resource: RESOURCE,
  });
  expect(redeemed).toMatchObject({ accessToken: expect.any(String) });
});

it('lets the person choose read and change only when the app asked to change things', async () => {
  const me = await signedIn();
  const asked = (await (await ask({ scope: 'write offline_access' }, me.cookie)).json()) as {
    pending: string;
    choices: string[];
  };
  expect(asked.choices).toEqual(['read', 'write']);

  const decided = await answer(
    { pending: asked.pending, decision: 'allow', access: 'write' },
    me.cookie,
  );
  expect(decided.status).toBe(200);
  const [grant] = await db.select().from(oauthGrant).where(eq(oauthGrant.userId, me.id));
  expect(grant?.access).toBe('write');

  /// An app that asked to read cannot be handed write at consent.
  const narrow = await signedIn();
  const readOnly = (await (await ask({}, narrow.cookie)).json()) as { pending: string };
  const over = await answer(
    { pending: readOnly.pending, decision: 'allow', access: 'write' },
    narrow.cookie,
  );
  expect(over.status).toBe(409);
  expect(await db.select().from(oauthGrant).where(eq(oauthGrant.userId, narrow.id))).toEqual([]);
  const [unspent] = await db
    .select()
    .from(oauthPending)
    .where(eq(oauthPending.hash, hashApiKey(readOnly.pending)));
  expect(unspent?.usedAt).toBeNull();
});

it('refuses the connection as access_denied and creates no grant', async () => {
  const me = await signedIn();
  const asked = (await (await ask({}, me.cookie)).json()) as { pending: string };
  const denied = await answer({ pending: asked.pending, decision: 'deny' }, me.cookie);
  expect(denied.status).toBe(200);
  const { redirect } = (await denied.json()) as { redirect: string };
  const back = new URL(redirect);
  expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
  expect(back.searchParams.get('error')).toBe('access_denied');
  expect(back.searchParams.get('error_description')).toEqual(expect.any(String));
  expect(back.searchParams.get('state')).toBe('state-123');
  expect(back.searchParams.get('iss')).toBe(ORIGIN);
  expect(back.searchParams.get('code')).toBeNull();

  expect(await db.select().from(oauthGrant).where(eq(oauthGrant.userId, me.id))).toEqual([]);
  const rows = await db
    .select()
    .from(audit)
    .where(and(eq(audit.actorId, me.id), eq(audit.action, 'oauth.deny')));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ action: 'oauth.deny', target: CLIENT_ID });
  expect(rows[0]?.detail).toMatchObject({ app: 'Example Chat', clientId: CLIENT_ID });
  /// The request is spent by the refusal too.
  const again = await answer({ pending: asked.pending, decision: 'allow' }, me.cookie);
  expect(again.status).toBe(404);
});

it('spends the pending request once and only for the person it names', async () => {
  const me = await signedIn();
  const other = await signedIn('viewer');
  const asked = (await (await ask({}, me.cookie)).json()) as { pending: string };

  const stranger = await answer({ pending: asked.pending, decision: 'allow' }, other.cookie);
  expect(stranger.status).toBe(404);
  expect(await db.select().from(oauthGrant).where(eq(oauthGrant.userId, other.id))).toEqual([]);

  expect((await answer({ pending: asked.pending, decision: 'allow' }, me.cookie)).status).toBe(200);
  const twice = await answer({ pending: asked.pending, decision: 'allow' }, me.cookie);
  expect(twice.status).toBe(404);
  expect(await db.select().from(oauthGrant).where(eq(oauthGrant.userId, me.id))).toHaveLength(1);
});

it('refuses a pending request that ran out or a grant past the connected-app limit', async () => {
  const me = await signedIn();
  const stale = (await (await ask({}, me.cookie)).json()) as { pending: string };
  await db
    .update(oauthPending)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(oauthPending.hash, hashApiKey(stale.pending)));
  expect((await answer({ pending: stale.pending, decision: 'allow' }, me.cookie)).status).toBe(404);

  const full = await signedIn();
  await db.insert(oauthGrant).values(
    Array.from({ length: limits.oauth.grantsMost }, (_, i) => ({
      id: `g-limit-${full.id}-${i}`,
      userId: full.id,
      clientId: CLIENT_ID,
      clientName: 'Example Chat',
      resource: RESOURCE,
      access: 'read' as const,
    })),
  );
  const asked = (await (await ask({}, full.cookie)).json()) as { pending: string };
  const refused = await answer({ pending: asked.pending, decision: 'allow' }, full.cookie);
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({
    error: expect.stringContaining('connected apps'),
  });
  expect(await db.select().from(oauthGrant).where(eq(oauthGrant.userId, full.id))).toHaveLength(
    limits.oauth.grantsMost,
  );
});

it('refuses an unknown client, an unregistered redirect or a repeated parameter without redirecting', async () => {
  const me = await signedIn();
  const cases: [string, Record<string, string | undefined>, RegExp][] = [
    ['no client', { client_id: undefined }, /client_id is required/],
    ['not https', { client_id: 'http://chat.example.com/client.json' }, /https/],
    ['private address', { client_id: 'https://127.0.0.1/client.json' }, /private|this machine/],
    ['no redirect', { redirect_uri: undefined }, /redirect_uri is required/],
    ['off by one', { redirect_uri: `${REDIRECT}x` }, /not one the app registered/],
    [
      'another path',
      { redirect_uri: 'https://chat.example.com/other' },
      /not one the app registered/,
    ],
  ];
  for (const [name, overrides, message] of cases) {
    const res = await ask(overrides, me.cookie);
    expect(res.status, name).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error, name).toMatch(message);
    expect(body, name).not.toHaveProperty('redirect');
  }

  const repeated = await app.request(
    `/v1/oauth/request?${queryOf()}&redirect_uri=${encodeURIComponent(REDIRECT)}`,
    { headers: { ...LOCAL, cookie: me.cookie } },
  );
  expect(repeated.status).toBe(400);
  expect(await repeated.json()).toMatchObject({ error: 'redirect_uri was sent more than once' });
});

it('sends the app back with the OAuth error when the client and redirect URI are trusted', async () => {
  const me = await signedIn();
  const cases: [string, Record<string, string | undefined>, string][] = [
    ['no response_type', { response_type: undefined }, 'invalid_request'],
    ['implicit', { response_type: 'token' }, 'unsupported_response_type'],
    ['no PKCE method', { code_challenge_method: undefined }, 'invalid_request'],
    ['plain PKCE', { code_challenge_method: 'plain' }, 'invalid_request'],
    ['short challenge', { code_challenge: 'short' }, 'invalid_request'],
    ['no resource', { resource: undefined }, 'invalid_target'],
    ['another resource', { resource: 'https://evil.example/v1/mcp' }, 'invalid_target'],
    ['another path', { resource: `${ORIGIN}/other` }, 'invalid_target'],
    ['unknown scope', { scope: 'admin' }, 'invalid_scope'],
    ['prompt login', { prompt: 'login' }, 'invalid_request'],
    ['fragment mode', { response_mode: 'fragment' }, 'invalid_request'],
    ['request object', { request: 'eyJ' }, 'request_not_supported'],
    ['request_uri', { request_uri: 'https://chat.example.com/req' }, 'request_uri_not_supported'],
    ['nonce', { nonce: 'n-1' }, 'invalid_request'],
  ];
  for (const [name, overrides, error] of cases) {
    const res = await ask(overrides, me.cookie);
    expect(res.status, name).toBe(200);
    expectNoStore(res);
    const body = (await res.json()) as {
      pending: null;
      redirect: string;
      app: { name: string; domain: string };
      choices: null;
    };
    expect(body.pending, name).toBeNull();
    expect(body.choices, name).toBeNull();
    expect(body.app, name).toEqual({ name: 'Example Chat', domain: 'chat.example.com' });
    const back = new URL(body.redirect);
    expect(`${back.origin}${back.pathname}`, name).toBe(REDIRECT);
    expect(back.searchParams.get('error'), name).toBe(error);
    expect(back.searchParams.get('error_description'), name).toEqual(expect.any(String));
    expect(back.searchParams.get('state'), name).toBe('state-123');
    expect(back.searchParams.get('iss'), name).toBe(ORIGIN);
    expect(back.searchParams.get('code'), name).toBeNull();
  }

  /// A state too long to be a nonce is refused and is not echoed back into the redirect.
  const long = await ask({ state: 's'.repeat(limits.oauth.stateChars + 1) }, me.cookie);
  expect(long.status).toBe(200);
  const back = new URL(((await long.json()) as { redirect: string }).redirect);
  expect(back.searchParams.get('error')).toBe('invalid_request');
  expect(back.searchParams.get('state')).toBeNull();
});

it('refuses to connect an app in a session opened for someone else', async () => {
  const me = await signedIn();
  const asked = (await (await ask({}, me.cookie)).json()) as { pending: string };
  const [person] = await db.select().from(user).where(eq(user.id, me.id));
  if (!person) throw new Error('no user');
  const core = buildApp(deps());
  const edition = new Hono<Vars>()
    .use('/v1/*', async (c, next) => {
      c.set('session', { user: person, org: person.orgId });
      c.set('actingFor', { name: 'Support', until: new Date().toISOString(), readOnly: false });
      await next();
    })
    .route('/', core);
  const consent = (decision: 'allow' | 'deny') =>
    edition.request('/v1/oauth/consent', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pending: asked.pending, decision }),
    });

  const allowed = await consent('allow');
  expect(allowed.status).toBe(403);
  expect(await allowed.json()).toEqual({ error: 'a support session cannot connect apps' });
  expect(await db.select().from(oauthGrant).where(eq(oauthGrant.userId, me.id))).toEqual([]);
  const [unspent] = await db
    .select()
    .from(oauthPending)
    .where(eq(oauthPending.hash, hashApiKey(asked.pending)));
  expect(unspent?.usedAt).toBeNull();

  /// Refusing is harmless, and spends the request like any other answer.
  const denied = await consent('deny');
  expect(denied.status).toBe(200);
  const back = new URL(((await denied.json()) as { redirect: string }).redirect);
  expect(back.searchParams.get('error')).toBe('access_denied');
  expect(await db.select().from(oauthGrant).where(eq(oauthGrant.userId, me.id))).toEqual([]);
});

it('requires a session and refuses a consent answer from another origin', async () => {
  expect((await ask({})).status).toBe(401);
  const me = await signedIn();
  const asked = (await (await ask({}, me.cookie)).json()) as { pending: string };

  const unsigned = await app.request('/v1/oauth/consent', {
    method: 'POST',
    headers: { ...LOCAL, 'content-type': 'application/json' },
    body: JSON.stringify({ pending: asked.pending, decision: 'allow' }),
  });
  expect(unsigned.status).toBe(401);

  const crossedHeaders: Record<string, string>[] = [
    { 'sec-fetch-site': 'cross-site' },
    { origin: 'https://evil.example' },
  ];
  for (const extra of crossedHeaders) {
    const crossed = await answer({ pending: asked.pending, decision: 'allow' }, me.cookie, extra);
    expect(crossed.status).toBe(403);
    expect(await crossed.json()).toEqual({ error: 'a write from another origin' });
  }
  const [unspent] = await db
    .select()
    .from(oauthPending)
    .where(eq(oauthPending.hash, hashApiKey(asked.pending)));
  expect(unspent?.usedAt).toBeNull();

  const same = await answer({ pending: asked.pending, decision: 'allow' }, me.cookie, {
    'sec-fetch-site': 'same-origin',
    origin: ORIGIN,
  });
  expect(same.status).toBe(200);
});

it('refuses a malformed consent answer in the contract shape', async () => {
  const me = await signedIn();
  const cases: unknown[] = [
    {},
    { pending: '', decision: 'allow' },
    { pending: 'p', decision: 'maybe' },
    { pending: 'p', decision: 'allow', access: 'admin' },
    { pending: 'p', decision: 'allow', extra: true },
  ];
  for (const body of cases) {
    const res = await answer(body, me.cookie);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: expect.any(String) });
  }
});

it('keeps the SHA-256 of the pending id, not the id itself', async () => {
  const me = await signedIn();
  const asked = (await (await ask({}, me.cookie)).json()) as { pending: string };
  const stored = await db.select().from(oauthPending).where(eq(oauthPending.userId, me.id));
  expect(stored).toHaveLength(1);
  expect(stored[0]?.hash).toBe(createHash('sha256').update(asked.pending).digest('hex'));
  expect(JSON.stringify(stored)).not.toContain(asked.pending);
});

/// The app's own call: no cookie, a form body, and the client naming itself with the metadata URL
/// it was identified by at authorization.
const TOKEN_FORM = 'application/x-www-form-urlencoded';

const formRequest = (path: string, fields: Record<string, string>) =>
  app.request(path, {
    method: 'POST',
    headers: { ...LOCAL, 'content-type': TOKEN_FORM },
    body: new URLSearchParams(fields).toString(),
  });

const drop = (fields: Record<string, string | undefined>): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) out[key] = value;
  return out;
};

/// A connected app's code, through the real consent flow: what the token endpoint is handed.
async function connectedCode(
  me: { id: string; cookie: string },
  options: { scope?: string; access?: 'read' | 'write' } = {},
): Promise<string> {
  const asked = (await (
    await ask({ scope: options.scope ?? 'read offline_access' }, me.cookie)
  ).json()) as { pending: string };
  const decided = await answer(
    { pending: asked.pending, decision: 'allow', access: options.access },
    me.cookie,
  );
  expect(decided.status).toBe(200);
  const { redirect } = (await decided.json()) as { redirect: string };
  return new URL(redirect).searchParams.get('code') ?? '';
}

const exchange = (code: string, overrides: Record<string, string | undefined> = {}) =>
  formRequest(
    '/v1/oauth/token',
    drop({
      grant_type: 'authorization_code',
      client_id: CLIENT_ID,
      code,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      resource: RESOURCE,
      ...overrides,
    }),
  );

const refreshWith = (refreshToken: string, overrides: Record<string, string | undefined> = {}) =>
  formRequest(
    '/v1/oauth/token',
    drop({
      grant_type: 'refresh_token',
      client_id: CLIENT_ID,
      refresh_token: refreshToken,
      resource: RESOURCE,
      ...overrides,
    }),
  );

interface TokenPair {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token: string;
  scope: string;
}

it('exchanges a code for a token pair, rotates the refresh token, and ends the grant on reuse', async () => {
  const me = await signedIn();
  const first = await exchange(await connectedCode(me));
  expect(first.status).toBe(200);
  expect(first.headers.get('cache-control')).toBe('no-store');
  expect(first.headers.get('pragma')).toBe('no-cache');
  const pair = (await first.json()) as TokenPair;
  expect(pair.token_type).toBe('Bearer');
  expect(pair.expires_in).toBe(Math.round(limits.oauth.accessLife / 1000));
  expect(pair.scope).toBe('read offline_access');
  expect(pair.access_token.startsWith('fsoa_')).toBe(true);
  expect(pair.refresh_token.startsWith('fsor_')).toBe(true);

  /// Only the SHA-256 of each token is kept: the pair itself is nowhere in the rows.
  const stored = await db.select().from(oauthToken);
  expect(stored.length).toBeGreaterThan(0);
  expect(JSON.stringify(stored)).not.toContain(pair.access_token);
  expect(JSON.stringify(stored)).not.toContain(pair.refresh_token);
  expect(stored.map((row) => row.hash)).toContain(hashApiKey(pair.access_token));
  expect(stored.map((row) => row.hash)).toContain(hashApiKey(pair.refresh_token));

  const opened = await resolveOAuthAccess(pair.access_token);
  expect(opened).toMatchObject({ resolved: { user: { id: me.id } } });

  /// Rotation hands out a fresh pair; the old refresh token stops working at once.
  const rotated = await refreshWith(pair.refresh_token);
  expect(rotated.status).toBe(200);
  const next = (await rotated.json()) as TokenPair;
  expect(next.access_token).not.toBe(pair.access_token);
  expect(next.refresh_token).not.toBe(pair.refresh_token);
  expect(next.scope).toBe('read offline_access');

  /// Presenting the old refresh token again is reuse, and ends the whole grant, new pair included.
  const reused = await refreshWith(pair.refresh_token);
  expect(reused.status).toBe(400);
  expect(await reused.json()).toMatchObject({
    error: 'invalid_grant',
    error_description: expect.any(String),
  });
  expect(await resolveOAuthAccess(next.access_token)).toEqual({ unresolved: 'revoked' });
  const after = await refreshWith(next.refresh_token);
  expect(after.status).toBe(400);
  expect(await after.json()).toMatchObject({ error: 'invalid_grant' });
});

it('echoes a read-and-change grant and requires the resource on refresh, without spending the token', async () => {
  const me = await signedIn();
  const code = await connectedCode(me, { scope: 'write offline_access', access: 'write' });
  const res = await exchange(code);
  expect(res.status).toBe(200);
  const pair = (await res.json()) as TokenPair;
  /// A grant that may change things also reads them: every changing tool can read, and read tools
  /// declare the `read` scope, so the token carries both.
  expect(pair.scope).toBe('read write offline_access');
  expect(await resolveOAuthAccess(pair.access_token)).toMatchObject({
    resolved: { grant: { access: 'write', resource: RESOURCE } },
  });

  /// RFC 8707: the resource is required on every exchange, the refresh included; left out it is a
  /// malformed request, refused before the token is read, so the token is still good afterwards.
  const left = await refreshWith(pair.refresh_token, { resource: undefined });
  expect(left.status).toBe(400);
  expect(await left.json()).toMatchObject({
    error: 'invalid_request',
    error_description: expect.any(String),
  });
  const rotated = await refreshWith(pair.refresh_token);
  expect(rotated.status).toBe(200);
  const next = (await rotated.json()) as TokenPair;
  expect(next.refresh_token).not.toBe(pair.refresh_token);
  expect(next.scope).toBe('read write offline_access');
});

it('refuses a code exchange with the wrong client, redirect, verifier or resource without spending it', async () => {
  const me = await signedIn();
  const code = await connectedCode(me);
  const cases: [string, Record<string, string | undefined>][] = [
    ['redirect off by one', { redirect_uri: `${REDIRECT}x` }],
    ['wrong verifier', { code_verifier: `${VERIFIER}x` }],
    ['another client', { client_id: 'https://other.example/app.json' }],
    ['another resource', { resource: `${ORIGIN}/other` }],
    ['another path on the origin', { resource: `${ORIGIN}/v1/mcp/` }],
  ];
  for (const [name, overrides] of cases) {
    const res = await exchange(code, overrides);
    expect(res.status, name).toBe(400);
    expect(await res.json(), name).toMatchObject({
      error: 'invalid_grant',
      error_description: expect.any(String),
    });
  }
  /// None of the refusals spent the code, so the app's own exchange still works once.
  const ok = await exchange(code);
  expect(ok.status).toBe(200);
  const pair = (await ok.json()) as TokenPair;

  /// A second exchange of the spent code is reuse, and ends the grant behind it.
  const twice = await exchange(code);
  expect(twice.status).toBe(400);
  expect(await twice.json()).toMatchObject({ error: 'invalid_grant' });
  expect(await resolveOAuthAccess(pair.access_token)).toEqual({ unresolved: 'revoked' });
  const [grant] = await db.select().from(oauthGrant).where(eq(oauthGrant.userId, me.id));
  expect(grant?.revokedAt).toBeInstanceOf(Date);
});

it('refuses a code that has run out', async () => {
  const me = await signedIn();
  const code = await connectedCode(me);
  await db
    .update(oauthCode)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(oauthCode.hash, hashApiKey(code)));
  const res = await exchange(code);
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ error: 'invalid_grant' });
});

it('asks for one grant only, a form body, and every field it needs', async () => {
  const me = await signedIn();
  const code = await connectedCode(me);
  const cases: [string, Record<string, string | undefined>, string][] = [
    ['no grant_type', { grant_type: undefined }, 'invalid_request'],
    ['no client_id', { client_id: undefined }, 'invalid_request'],
    ['http client_id', { client_id: 'http://chat.example.com/client.json' }, 'invalid_client'],
    ['no code', { code: undefined }, 'invalid_request'],
    ['no redirect_uri', { redirect_uri: undefined }, 'invalid_request'],
    ['no verifier', { code_verifier: undefined }, 'invalid_request'],
    ['no resource', { resource: undefined }, 'invalid_request'],
    ['unknown scope', { scope: 'admin' }, 'invalid_scope'],
    ['implicit grant', { grant_type: 'implicit' }, 'unsupported_grant_type'],
    ['password grant', { grant_type: 'password' }, 'unsupported_grant_type'],
    ['client credentials', { grant_type: 'client_credentials' }, 'unsupported_grant_type'],
    ['refresh without a token', { grant_type: 'refresh_token' }, 'invalid_request'],
  ];
  for (const [name, overrides, error] of cases) {
    const res = await exchange(code, overrides);
    expect(res.status, name).toBe(400);
    expect(res.headers.get('cache-control'), name).toBe('no-store');
    expect(await res.json(), name).toMatchObject({
      error,
      error_description: expect.any(String),
    });
  }

  const json = await app.request('/v1/oauth/token', {
    method: 'POST',
    headers: { ...LOCAL, 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'authorization_code', client_id: CLIENT_ID, code }),
  });
  expect(json.status).toBe(400);
  expect(await json.json()).toMatchObject({ error: 'invalid_request' });

  const repeated = await app.request('/v1/oauth/token', {
    method: 'POST',
    headers: { ...LOCAL, 'content-type': TOKEN_FORM },
    body: `grant_type=authorization_code&code=${code}&code=${code}&client_id=${encodeURIComponent(CLIENT_ID)}`,
  });
  expect(repeated.status).toBe(400);
  expect(await repeated.json()).toEqual({
    error: 'invalid_request',
    error_description: 'code was sent more than once',
  });

  /// None of the malformed requests reached the exchange: the code is still good.
  expect((await exchange(code)).status).toBe(200);
});

it('refuses a refresh token from another client or resource, or one that has expired, without spending it', async () => {
  const me = await signedIn();
  const pair = (await (await exchange(await connectedCode(me))).json()) as TokenPair;
  for (const [name, overrides] of [
    ['another client', { client_id: 'https://other.example/app.json' }],
    ['another resource', { resource: `${ORIGIN}/other` }],
  ] as [string, Record<string, string>][]) {
    const res = await refreshWith(pair.refresh_token, overrides);
    expect(res.status, name).toBe(400);
    expect(await res.json(), name).toMatchObject({
      error: 'invalid_grant',
      error_description: expect.any(String),
    });
  }
  expect((await refreshWith(pair.refresh_token)).status).toBe(200);

  const second = (await (await exchange(await connectedCode(me))).json()) as TokenPair;
  await db
    .update(oauthToken)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(oauthToken.hash, hashApiKey(second.refresh_token)));
  const stale = await refreshWith(second.refresh_token);
  expect(stale.status).toBe(400);
  expect(await stale.json()).toMatchObject({ error: 'invalid_grant' });
});

it('ends the grant only for the app the token was issued to, and answers 200 for any token it does not know', async () => {
  const me = await signedIn();
  const pair = (await (await exchange(await connectedCode(me))).json()) as TokenPair;
  const revoke = (fields: Record<string, string>) => formRequest('/v1/oauth/revoke', fields);

  /// Another app holding this token cannot end the grant with it.
  const foreign = await revoke({
    token: pair.access_token,
    client_id: 'https://other.example/app.json',
  });
  expect(foreign.status).toBe(200);
  expect(foreign.headers.get('cache-control')).toBe('no-store');
  expect(await foreign.json()).toEqual({ ok: true });
  expect(await resolveOAuthAccess(pair.access_token)).toMatchObject({
    resolved: { grant: { clientId: CLIENT_ID } },
  });

  /// A token this install does not know answers like a revoked one, so nothing can be probed.
  const unknown = await revoke({ token: 'fsoa_not-a-real-token', client_id: CLIENT_ID });
  expect(unknown.status).toBe(200);
  expect(await unknown.json()).toEqual({ ok: true });

  for (const [name, fields, error] of [
    ['no token', { client_id: CLIENT_ID }, 'invalid_request'],
    ['no client', { token: pair.access_token }, 'invalid_request'],
    [
      'http client',
      { token: pair.access_token, client_id: 'http://chat.example.com/c.json' },
      'invalid_client',
    ],
  ] as [string, Record<string, string>, string][]) {
    const res = await revoke(fields);
    expect(res.status, name).toBe(400);
    expect(await res.json(), name).toMatchObject({
      error,
      error_description: expect.any(String),
    });
  }

  /// The app that holds the token ends the grant: the access token stops at once and the refresh
  /// token cannot rotate it back to life.
  const own = await revoke({ token: pair.refresh_token, client_id: CLIENT_ID });
  expect(own.status).toBe(200);
  expect(await own.json()).toEqual({ ok: true });
  expect(await resolveOAuthAccess(pair.access_token)).toEqual({ unresolved: 'revoked' });
  const rotated = await refreshWith(pair.refresh_token);
  expect(rotated.status).toBe(400);
  expect(await rotated.json()).toMatchObject({ error: 'invalid_grant' });

  /// Revoking what is already dead is still 200.
  expect((await revoke({ token: pair.access_token, client_id: CLIENT_ID })).status).toBe(200);
});
