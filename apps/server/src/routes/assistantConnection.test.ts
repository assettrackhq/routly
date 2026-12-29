// A person's own ChatGPT plan connection against stand-ins for OpenAI's endpoints, through
// buildApp() so the contract's drift check holds every answer. No test here reaches the network.
import { generateKeyPairSync, type KeyObject, randomUUID, sign } from 'node:crypto';
import type { ChatGptConnection, DeviceCode } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Vars } from './kit.js';

process.env.FS_SECRET_KEY = 'a secret long enough to seal chatgpt tokens with';
/// Short deadlines so a stalled OpenAI request ends promptly in this suite.
process.env.FS_CHATGPT_REFRESH_TIMEOUT_SECONDS = '0.5';
process.env.FS_CHATGPT_REVOKE_TIMEOUT_SECONDS = '0.5';

const { db } = await import('../db/client.js');
const { acrossOrgs } = await import('../db/org.js');
const { ORG } = await import('../db/schema.js');
const { audit, chatGptConnection, chatGptHost, deviceLogin, user } = await import(
  '../db/schema.js'
);
const { withOrg } = await import('../db/org.js');
const { hashPassword } = await import('../auth/password.js');
const { connectionStatus, credentialFor, ensureHostId } = await import('../access/chatgpt.js');
const { contextOf } = await import('../access/chatgptRenew.js');
const { env } = await import('../config/env.js');
const { limits } = await import('../config/limits.js');
const { clearJwksCache } = await import('../infra/chatgptToken.js');
const { seal, unseal } = await import('../infra/sealed.js');
const { createChatGptAssistant } = await import('../domain/assistant/provider.js');
const ports = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const app = buildApp(ports.deps());
const PASSWORD = 'a long enough password for chatgpt tests';
const AUTH = 'https://auth.openai.com';
const API = 'https://api.openai.com/v1';
const PLAN = 'chatgpt.tokens.use.direct';
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN}`;

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = {
  ...(keys.publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
  kid: 'kid-1',
  alg: 'RS256',
  use: 'sig',
};
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function signJwt(
  payload: Record<string, unknown>,
  key: KeyObject = keys.privateKey,
  kid = 'kid-1',
): string {
  const head = encode({ alg: 'RS256', kid, typ: 'JWT' });
  const body = encode(payload);
  const sig = sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url');
  return `${head}.${body}.${sig}`;
}
const nowSec = () => Math.floor(Date.now() / 1000);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type TokenInput = {
  nonce: string;
  clientId: string;
  sub: string;
  workspace: string | null;
  email: string;
  exp?: number;
  idExtra?: Record<string, unknown>;
  accessScope?: string;
  accessExtra?: Record<string, unknown>;
  idKey?: KeyObject;
  accessKey?: KeyObject;
};
function tokensFor(input: TokenInput) {
  const meta: Record<string, unknown> = {};
  if (input.workspace !== null) meta.workspace_id = input.workspace;
  const idPayload = {
    iss: AUTH,
    aud: input.clientId,
    sub: input.sub,
    exp: input.exp ?? nowSec() + 3600,
    iat: nowSec(),
    nonce: input.nonce,
    email: input.email,
    'https://api.openai.com/auth': meta,
    ...input.idExtra,
  };
  const accessPayload = {
    iss: AUTH,
    aud: API,
    sub: input.sub,
    exp: nowSec() + 3600,
    scope: input.accessScope ?? SCOPES,
    ...input.accessExtra,
  };
  return {
    clientId: input.clientId,
    nonce: input.nonce,
    idToken: signJwt(idPayload, input.idKey),
    accessToken: signJwt(accessPayload, input.accessKey),
    refreshToken: 'rt_fixture_refresh',
    expiresIn: 3600,
    scope: SCOPES,
  };
}
type TokenOverrides = Partial<Omit<TokenInput, 'nonce' | 'clientId'>> & {
  nonce?: string;
  clientId?: string;
};
function session(who: 'ana' | 'ben', overrides: TokenOverrides = {}) {
  const { clientId = `oaiapp_${who}`, nonce = `nonce-${who}`, ...rest } = overrides;
  return tokensFor({
    clientId,
    nonce,
    sub: `sub-${who}`,
    workspace: `ws-${who}`,
    email: `${who}@example.com`,
    ...rest,
  });
}

let jwksHandler = () => json({ keys: [jwk] });
let modelsHandler: () => Response = () =>
  json({ models: [{ slug: 'gpt-4.1', display_name: 'GPT 4.1', visibility: 'list' }] });
let extraHandler:
  | ((url: string, init?: RequestInit) => Response | Promise<Response> | undefined)
  | null = null;
let fetched: string[] = [];
const fakeFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  fetched.push(url);
  if (url === `${AUTH}/.well-known/jwks.json`) return jwksHandler();
  if (url === `${API}/models`) return modelsHandler();
  const custom = await extraHandler?.(url, init);
  if (custom) return custom;
  throw new Error(`unexpected fetch ${url}`);
};

beforeEach(async () => {
  clearJwksCache();
  fetched = [];
  jwksHandler = () => json({ keys: [jwk] });
  modelsHandler = () =>
    json({ models: [{ slug: 'gpt-4.1', display_name: 'GPT 4.1', visibility: 'list' }] });
  extraHandler = null;
  vi.stubGlobal('fetch', fakeFetch);
  await withOrg(ORG, () => db.delete(chatGptConnection).where(eq(chatGptConnection.orgId, ORG)));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function signIn(id: string, email: string, role: 'owner' | 'viewer') {
  await db
    .insert(user)
    .values({ id, email, name: id, role, passwordHash: await hashPassword(PASSWORD) });
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  expect(res.status).toBe(200);
  return (res.headers.get('set-cookie') ?? '').split(';')[0] as string;
}
const ana = await signIn('cg-ana', 'cg-ana@example.com', 'owner');
const ben = await signIn('cg-ben', 'cg-ben@example.com', 'viewer');

type CallOptions = {
  cookie?: string;
  body?: unknown;
  headers?: Record<string, string>;
  env?: Record<string, unknown>;
};
async function call(method: string, path: string, opts: CallOptions = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.cookie) headers.cookie = opts.cookie;
  return app.request(
    path,
    {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    },
    opts.env as never,
  );
}

async function handoff(cookie: string, client = 'routly-cli on test') {
  const start = await call('POST', '/v1/device', { body: { client, purpose: 'chatgpt' } });
  expect(start.status).toBe(201);
  const started = (await start.json()) as DeviceCode & { hostId?: string };
  expect(started.hostId).toMatch(/^routly-/);
  const approve = await call('POST', `/v1/device/${started.userCode}/approve`, {
    cookie,
    body: {},
  });
  expect(approve.status).toBe(200);
  expect(await approve.json()).toMatchObject({ purpose: 'chatgpt', state: 'approved' });
  const poll = await call('POST', '/v1/device/token', {
    body: { deviceCode: started.deviceCode },
  });
  expect(poll.status).toBe(200);
  const got = (await poll.json()) as { state: string; deposit: string; secret?: string };
  expect(got).toMatchObject({ state: 'approved' });
  expect(got.secret).toBeUndefined();
  expect(got.deposit).toEqual(expect.any(String));
  return { started, deposit: got.deposit, hostId: started.hostId as string };
}
type Handoff = Awaited<ReturnType<typeof handoff>>;
const depositBody = (
  flow: Handoff,
  tokens: ReturnType<typeof tokensFor>,
  overrides: Record<string, unknown> = {},
) => ({
  deposit: flow.deposit,
  clientId: tokens.clientId,
  hostId: flow.hostId,
  nonce: tokens.nonce,
  idToken: tokens.idToken,
  accessToken: tokens.accessToken,
  refreshToken: tokens.refreshToken,
  expiresIn: tokens.expiresIn,
  scope: tokens.scope,
  ...overrides,
});
const deposit = (
  flow: Handoff,
  tokens: ReturnType<typeof tokensFor>,
  overrides: Record<string, unknown> = {},
) =>
  call('POST', '/v1/ask-panel/connection', {
    body: depositBody(flow, tokens, overrides),
  });

type Seed = {
  userId: string;
  id?: string;
  clientId?: string;
  subject?: string;
  workspace?: string;
  email?: string;
  model?: string;
  accessToken?: string;
  refreshToken?: string;
  accessExpiresAt?: Date;
  hostId?: string;
};
async function seedConnection(seed: Seed) {
  const id = seed.id ?? `conn-${randomUUID()}`;
  const row = {
    orgId: ORG,
    id,
    userId: seed.userId,
    hostId: seed.hostId ?? (await ensureHostId(ORG)),
    clientId: seed.clientId ?? `oaiapp_${seed.userId}`,
    subject: seed.subject ?? `sub-${seed.userId}`,
    email: seed.email ?? `${seed.userId.replace(/^cg-/, '')}@example.com`,
    workspace: seed.workspace ?? `ws-${seed.userId}`,
    scope: SCOPES,
    model: seed.model ?? 'gpt-4.1',
    refreshSealed: seal(
      seed.refreshToken ?? `rt-${seed.userId}`,
      contextOf(ORG, seed.userId, id, 'refresh'),
    ),
    accessSealed: seal(
      seed.accessToken ?? `at-${seed.userId}`,
      contextOf(ORG, seed.userId, id, 'access'),
    ),
    accessExpiresAt: seed.accessExpiresAt ?? new Date(Date.now() + 3_600_000),
  };
  await withOrg(ORG, () => db.insert(chatGptConnection).values(row));
  return row;
}

const allRows = () => withOrg(ORG, () => db.select().from(chatGptConnection));
const rowsOf = (userId: string) =>
  withOrg(ORG, () =>
    db.select().from(chatGptConnection).where(eq(chatGptConnection.userId, userId)),
  );

it('connects only after console approval, seals the tokens and shows them to nobody else', async () => {
  const before = await call('GET', '/v1/ask-panel/connection', { cookie: ana });
  expect(before.status).toBe(200);
  expect(await before.json()).toMatchObject({
    connected: false,
    account: null,
    workspace: null,
    model: null,
    connectedAt: null,
    usageUrl: 'https://chatgpt.com/settings/usage',
    canConnect: true,
  });

  const flow = await handoff(ana);
  expect(await ensureHostId(ORG)).toBe(flow.hostId);
  expect(await ensureHostId(ORG)).toBe(flow.hostId);
  const hosts = await withOrg(ORG, () => db.select().from(chatGptHost));
  expect(hosts).toHaveLength(1);

  const kept = env.secretKey;
  (env as { secretKey: string }).secretKey = '';
  try {
    expect(
      await (await call('GET', '/v1/ask-panel/connection', { cookie: ana })).json(),
    ).toMatchObject({ canConnect: false });
    const refused = await deposit(flow, session('ana'));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: expect.stringContaining('FS_SECRET_KEY') });
  } finally {
    (env as { secretKey: string }).secretKey = kept;
  }

  const tokens = session('ana');
  const made = await deposit(flow, tokens);
  expect(made.status, await made.clone().text()).toBe(201);
  const shown = (await made.json()) as ChatGptConnection;
  expect(shown).toMatchObject({
    connected: true,
    account: 'ana@example.com',
    workspace: 'ws-ana',
    model: 'gpt-4.1',
    usageUrl: 'https://chatgpt.com/settings/usage',
    canConnect: true,
  });
  expect(shown.connectedAt).toEqual(expect.any(String));
  for (const secret of [tokens.idToken, tokens.accessToken, tokens.refreshToken, flow.deposit])
    expect(JSON.stringify(shown)).not.toContain(secret);

  const rows = await rowsOf('cg-ana');
  expect(rows).toHaveLength(1);
  const row = rows[0]!;
  expect(row).toMatchObject({
    userId: 'cg-ana',
    hostId: flow.hostId,
    clientId: 'oaiapp_ana',
    subject: 'sub-ana',
    workspace: 'ws-ana',
    email: 'ana@example.com',
    model: 'gpt-4.1',
    scope: SCOPES,
  });
  expect(row.refreshSealed).not.toContain(tokens.refreshToken);
  expect(row.accessSealed).not.toContain(tokens.accessToken);
  expect(unseal(row.refreshSealed, contextOf(ORG, 'cg-ana', row.id, 'refresh'))).toBe(
    tokens.refreshToken,
  );
  expect(unseal(row.accessSealed, contextOf(ORG, 'cg-ana', row.id, 'access'))).toBe(
    tokens.accessToken,
  );
  expect(() => unseal(row.refreshSealed, contextOf(ORG, 'cg-ben', row.id, 'refresh'))).toThrow();
  expect(() =>
    unseal(row.refreshSealed, contextOf(ORG, 'cg-ana', 'other-row', 'refresh')),
  ).toThrow();

  const [login] = await acrossOrgs(() =>
    db.select().from(deviceLogin).where(eq(deviceLogin.userCode, flow.started.userCode)),
  );
  expect(login).toMatchObject({ purpose: 'chatgpt', state: 'used', keyId: null });
  expect(login?.depositHash).toEqual(expect.any(String));
  expect(login?.depositUsedAt).toBeInstanceOf(Date);
  expect(JSON.stringify(login)).not.toContain(flow.deposit);

  expect(
    (await call('POST', '/v1/device/token', { body: { deviceCode: flow.started.deviceCode } }))
      .status,
  ).toBe(410);
  expect((await deposit(flow, tokens)).status).toBe(410);

  expect(
    await (await call('GET', '/v1/ask-panel/connection', { cookie: ana })).json(),
  ).toMatchObject({
    connected: true,
    account: 'ana@example.com',
  });
  expect(
    await (await call('GET', '/v1/ask-panel/connection', { cookie: ben })).json(),
  ).toMatchObject({
    connected: false,
    account: null,
  });

  const rowsAudit = await db.select().from(audit);
  expect(rowsAudit.map((one) => one.action)).toEqual(
    expect.arrayContaining(['assistant.approve', 'assistant.handoff', 'assistant.connect']),
  );
  const text = JSON.stringify(rowsAudit);
  for (const secret of [tokens.idToken, tokens.accessToken, tokens.refreshToken, flow.deposit])
    expect(text).not.toContain(secret);
});

it('refuses unverified tokens, wrong hosts, missing plan scope and ineligible plans, storing nothing', async () => {
  const flow = await handoff(ben);
  const resetModels = () => {
    modelsHandler = () => json({ models: [{ slug: 'gpt-4.1', visibility: 'list' }] });
  };
  const models = (handler: () => Response) => () => {
    modelsHandler = handler;
    return resetModels;
  };
  const refusal = (status: number) => models(() => json({ error: 'no' }, status));
  const jwksDown = () => {
    clearJwksCache();
    jwksHandler = () => json({ error: 'down' }, 500);
    return () => {
      jwksHandler = () => json({ keys: [jwk] });
    };
  };
  const b = (overrides: TokenOverrides = {}) => session('ben', overrides);
  const badId = /ID token did not verify/;
  const noPlan = /did not grant the assistant/;
  type Case = [
    name: string,
    tokens: ReturnType<typeof tokensFor>,
    status: number,
    error: RegExp,
    overrides?: Record<string, unknown>,
    arrange?: () => () => void,
  ];
  const cases: Case[] = [
    ['bad signature', b({ idKey: other.privateKey }), 400, badId],
    ['wrong nonce', b({ idExtra: { nonce: 'someone-elses-nonce' } }), 400, badId],
    ['wrong audience', b({ idExtra: { aud: 'oaiapp_other' } }), 400, badId],
    ['expired ID token', b({ exp: nowSec() - 60 }), 400, badId],
    ['wrong issuer', b({ idExtra: { iss: 'https://evil.example.com' } }), 400, badId],
    ['no workspace', b({ workspace: null }), 409, /names no workspace/],
    [
      'bad access token signature',
      b({ accessKey: other.privateKey }),
      400,
      /access token did not verify/,
    ],
    [
      'access token for another subject',
      b({ accessExtra: { sub: 'sub-other' } }),
      409,
      /another account/,
    ],
    ['body scope lacks plan permission', b(), 409, noPlan, { scope: 'openid profile email' }],
    ['access token lacks plan permission', b({ accessScope: 'openid profile email' }), 409, noPlan],
    ['another install host', b(), 409, /another install host/, { hostId: 'routly-another-host' }],
    ['models refused 401', b(), 409, /not eligible/, undefined, refusal(401)],
    ['models refused 403', b(), 409, /not eligible/, undefined, refusal(403)],
    ['models unreachable 500', b(), 502, /could not be reached/, undefined, refusal(500)],
    ['no model listed', b(), 409, /lists no model/, undefined, models(() => json({ models: [] }))],
    ['JWKS unavailable', b(), 502, /keys could not be read/, undefined, jwksDown],
    [
      'model list only hidden entries',
      b(),
      409,
      /lists no model/,
      undefined,
      models(() => json({ models: [{ slug: 'hidden', visibility: 'hide' }] })),
    ],
  ];
  for (const [name, tokens, status, error, overrides, arrange] of cases) {
    const restore = arrange?.();
    try {
      const res = await deposit(flow, tokens, overrides);
      expect(res.status, name).toBe(status);
      expect(await res.json(), name).toMatchObject({ error: expect.stringMatching(error) });
    } finally {
      restore?.();
    }
    expect(await allRows(), name).toHaveLength(0);
  }
  expect((await call('POST', '/v1/ask-panel/connection', { body: {} })).status).toBe(400);

  /// The approval was never spent by a refusal, so the valid attempt still connects.
  const made = await deposit(flow, session('ben'));
  expect(made.status).toBe(201);
});

it('refuses plain-http deposits, support sessions and API keys', async () => {
  const insecure = await call('POST', 'http://fleet.example.com/v1/ask-panel/connection', {
    body: {},
  });
  expect(insecure.status).toBe(403);
  expect(await insecure.json()).toMatchObject({ error: expect.stringContaining('HTTPS') });

  const edge = limits.edge as { trustedProxies: number };
  const was = edge.trustedProxies;
  /// The socket decides the transport: a plain socket never looks encrypted, whatever the URL
  /// target or the headers claim.
  const socket = (remoteAddress: string, encrypted = false) => ({
    incoming: { socket: { remoteAddress, encrypted } },
  });
  const post = (path: string, env?: Record<string, unknown>, headers?: Record<string, string>) =>
    call('POST', path, { body: {}, env, headers });
  const httpsTarget = 'https://fleet.example.com/v1/ask-panel/connection';
  expect((await post(httpsTarget, socket('203.0.113.5'))).status).toBe(403);
  expect(
    (await post(httpsTarget, socket('203.0.113.5'), { 'x-forwarded-proto': 'https' })).status,
  ).toBe(403);
  expect((await post('/v1/ask-panel/connection', socket('203.0.113.5'))).status).toBe(403);
  edge.trustedProxies = 1;
  try {
    expect((await post(httpsTarget, socket('203.0.113.5'))).status).toBe(403);
    expect(
      (await post(httpsTarget, socket('203.0.113.5'), { 'x-forwarded-proto': 'https' })).status,
    ).toBe(403);
    expect(
      (await post(httpsTarget, socket('172.18.0.4'), { 'x-forwarded-proto': 'https' })).status,
    ).toBe(400);
  } finally {
    edge.trustedProxies = was;
  }
  expect(
    (await post(httpsTarget, socket('203.0.113.5', true), { 'x-forwarded-proto': 'http' })).status,
  ).toBe(400);
  expect((await post('/v1/ask-panel/connection', socket('127.0.0.1'))).status).toBe(400);
  expect((await post('/v1/ask-panel/connection', socket('::ffff:127.0.0.1'))).status).toBe(400);

  expect((await call('GET', '/v1/ask-panel/connection')).status).toBe(401);
  expect((await call('DELETE', '/v1/ask-panel/connection')).status).toBe(401);
  for (const method of ['GET', 'DELETE'])
    expect(
      (
        await call(method, '/v1/ask-panel/connection', {
          headers: { authorization: 'Bearer fsk_not_a_real_key' },
        })
      ).status,
    ).toBe(401);

  const [person] = (await db.select().from(user)).filter((one) => one.id === 'cg-ana');
  if (!person) throw new Error('no user');
  const support = new Hono<Vars>()
    .use('/v1/*', async (c, next) => {
      c.set('session', { user: person, org: ORG });
      c.set('actingFor', { name: 'Support', until: new Date().toISOString(), readOnly: true });
      await next();
    })
    .route('/', app);
  for (const method of ['GET', 'DELETE']) {
    const res = await support.request('/v1/ask-panel/connection', { method });
    expect(res.status).toBe(403);
  }
});

it('refuses the deposit when reading a socket field throws, never falling back on the URL or headers', async () => {
  const boom = () => {
    throw new Error('socket accessor exploded');
  };
  const throwing = (target: object, key: string) =>
    Object.defineProperty(target, key, { get: boom, enumerable: true });
  const post = (path: string, env: Record<string, unknown>, headers?: Record<string, string>) =>
    call('POST', path, { body: {}, env, headers });
  const secure = 'https://fleet.example.com/v1/ask-panel/connection';
  const loopback = 'http://127.0.0.1:5181/v1/ask-panel/connection';

  const envThrows: Record<string, unknown> = {};
  throwing(envThrows, 'incoming');
  expect((await post(secure, envThrows)).status).toBe(403);
  expect((await post(loopback, envThrows)).status).toBe(403);

  const proxyEnv = new Proxy(
    { incoming: { socket: {} } },
    {
      get() {
        throw new Error('proxy trap exploded');
      },
    },
  );
  expect((await post(secure, proxyEnv as Record<string, unknown>)).status).toBe(403);

  const incomingThrows: Record<string, unknown> = {};
  throwing(incomingThrows, 'socket');
  expect((await post(secure, { incoming: incomingThrows })).status).toBe(403);
  expect((await post(loopback, { incoming: incomingThrows })).status).toBe(403);

  const peerThrows: Record<string, unknown> = { encrypted: false };
  throwing(peerThrows, 'remoteAddress');
  expect((await post(secure, { incoming: { socket: peerThrows } })).status).toBe(403);
  expect((await post(loopback, { incoming: { socket: peerThrows } })).status).toBe(403);

  /// A throwing encrypted flag on an otherwise loopback-looking request is unknown, not plain
  /// http: the loopback development path must not accept it.
  const tlsThrows: Record<string, unknown> = { remoteAddress: '127.0.0.1' };
  throwing(tlsThrows, 'encrypted');
  expect((await post(secure, { incoming: { socket: tlsThrows } })).status).toBe(403);
  expect((await post(loopback, { incoming: { socket: tlsThrows } })).status).toBe(403);

  /// Nor may X-Forwarded-Proto: https through a trusted proxy turn an unreadable socket into TLS.
  const edge = limits.edge as { trustedProxies: number };
  const was = edge.trustedProxies;
  edge.trustedProxies = 1;
  try {
    const proxied: Record<string, unknown> = { remoteAddress: '172.18.0.4' };
    throwing(proxied, 'encrypted');
    expect(
      (await post(secure, { incoming: { socket: proxied } }, { 'x-forwarded-proto': 'https' }))
        .status,
    ).toBe(403);
  } finally {
    edge.trustedProxies = was;
  }
  expect(await allRows()).toHaveLength(0);
});

it('binds an issued client to the approved person and verified subject and isolates both people', async () => {
  const seeded = await seedConnection({
    userId: 'cg-ana',
    clientId: 'oaiapp_shared',
    subject: 'sub-ana',
    workspace: 'ws-ana',
    model: 'gpt-4.1',
  });
  const flow = await handoff(ben);
  const stolen = await deposit(
    flow,
    session('ben', { clientId: 'oaiapp_shared', sub: 'sub-ana', workspace: 'ws-ana' }),
  );
  expect(stolen.status).toBe(409);
  expect(await stolen.json()).toMatchObject({
    error: expect.stringContaining('bound to another ChatGPT account'),
  });
  const sameSubject = await deposit(
    flow,
    session('ben', { clientId: 'oaiapp_shared', sub: 'sub-ana', workspace: 'ws-ana' }),
  );
  expect(sameSubject.status).toBe(409);

  const mine = await deposit(flow, session('ben'));
  expect(mine.status).toBe(201);
  expect(((await mine.json()) as ChatGptConnection).account).toBe('ben@example.com');

  expect(
    await (await call('GET', '/v1/ask-panel/connection', { cookie: ana })).json(),
  ).toMatchObject({
    connected: true,
    account: 'ana@example.com',
    workspace: 'ws-ana',
    model: 'gpt-4.1',
  });
  const rows = await allRows();
  expect(rows).toHaveLength(2);
  const kept = rows.find((row) => row.userId === 'cg-ana');
  expect(kept?.id).toBe(seeded.id);

  extraHandler = (url) =>
    url === `${AUTH}/api/accounts/oauth/revoke` ? new Response('', { status: 200 }) : undefined;
  expect((await call('DELETE', '/v1/ask-panel/connection', { cookie: ben })).status).toBe(200);
  expect(
    await (await call('GET', '/v1/ask-panel/connection', { cookie: ben })).json(),
  ).toMatchObject({
    connected: false,
  });
  expect(
    await (await call('GET', '/v1/ask-panel/connection', { cookie: ana })).json(),
  ).toMatchObject({
    connected: true,
    account: 'ana@example.com',
  });
});

it('serialises refresh, rotates the sealed tokens, and deletes a credential OpenAI proves dead', async () => {
  await seedConnection({
    userId: 'cg-ana',
    clientId: 'oaiapp_ana',
    model: 'gpt-5.4',
    refreshToken: 'rt-old',
    accessToken: 'at-old',
    accessExpiresAt: new Date(Date.now() - 1000),
  });
  const refreshCalls: string[] = [];
  extraHandler = (url, init) => {
    if (url !== `${AUTH}/api/accounts/oauth/token`) return undefined;
    const form = new URLSearchParams(String(init?.body));
    refreshCalls.push(form.get('refresh_token') ?? '');
    expect(form.get('grant_type')).toBe('refresh_token');
    expect(form.get('client_id')).toBe('oaiapp_ana');
    const n = refreshCalls.length;
    return json({ access_token: `at-${n}`, refresh_token: `rt-${n}`, expires_in: 3600 });
  };
  const who = { id: 'cg-ana', orgId: ORG };
  const [one, two] = await Promise.all([credentialFor(who), credentialFor(who)]);
  expect(refreshCalls).toEqual(['rt-old']);
  expect(one).toEqual({ accessToken: 'at-1', model: 'gpt-5.4' });
  expect(two).toEqual(one);

  let rows = await rowsOf('cg-ana');
  const row = rows[0]!;
  expect(row.refreshSealed).not.toContain('rt-1');
  expect(unseal(row.refreshSealed, contextOf(ORG, 'cg-ana', row.id, 'refresh'))).toBe('rt-1');
  expect(unseal(row.accessSealed, contextOf(ORG, 'cg-ana', row.id, 'access'))).toBe('at-1');

  await withOrg(ORG, () =>
    db
      .update(chatGptConnection)
      .set({ accessExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(chatGptConnection.userId, 'cg-ana')),
  );
  expect(await credentialFor(who)).toEqual({ accessToken: 'at-2', model: 'gpt-5.4' });
  expect(refreshCalls).toEqual(['rt-old', 'rt-1']);

  extraHandler = (url) =>
    url === `${AUTH}/api/accounts/oauth/token`
      ? json({ error: { code: 'invalid_grant' } }, 400)
      : undefined;
  await withOrg(ORG, () =>
    db
      .update(chatGptConnection)
      .set({ accessExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(chatGptConnection.userId, 'cg-ana')),
  );
  await expect(credentialFor(who)).rejects.toMatchObject({ code: 'revoked' });
  rows = await rowsOf('cg-ana');
  expect(rows).toHaveLength(0);
  expect(await credentialFor(who)).toBeNull();

  await seedConnection({
    userId: 'cg-ben',
    accessExpiresAt: new Date(Date.now() - 1000),
    refreshToken: 'rt-ben',
  });
  extraHandler = (url) => {
    if (url === `${AUTH}/api/accounts/oauth/token`) throw new TypeError('offline');
    return undefined;
  };
  await expect(credentialFor({ id: 'cg-ben', orgId: ORG })).rejects.toMatchObject({
    code: 'unreachable',
  });
  expect(await rowsOf('cg-ben')).toHaveLength(1);

  await withOrg(ORG, () =>
    db
      .update(chatGptConnection)
      .set({ accessExpiresAt: new Date(Date.now() + 3_600_000) })
      .where(eq(chatGptConnection.userId, 'cg-ben')),
  );
  extraHandler = () => {
    throw new Error('cached token must not call OpenAI');
  };
  expect(await credentialFor({ id: 'cg-ben', orgId: ORG })).toEqual({
    accessToken: 'at-cg-ben',
    model: 'gpt-4.1',
  });
});

it('stops only the aborted question waiting on a shared renewal', async () => {
  await seedConnection({
    userId: 'cg-ana',
    refreshToken: 'rt-old',
    accessToken: 'at-old',
    accessExpiresAt: new Date(Date.now() - 1000),
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const fetchStarted = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const signals: AbortSignal[] = [];
  extraHandler = (url, init) => {
    if (url !== `${AUTH}/api/accounts/oauth/token`) return undefined;
    if (init?.signal) signals.push(init.signal);
    entered();
    return gate.then(() =>
      json({ access_token: 'at-new', refresh_token: 'rt-new', expires_in: 3600 }),
    );
  };
  const who = { id: 'cg-ana', orgId: ORG };
  const abort = new AbortController();
  const stopped = credentialFor(who, abort.signal);
  const waiting = credentialFor(who);
  await fetchStarted;
  abort.abort(new DOMException('question over', 'AbortError'));
  await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
  expect(signals).toHaveLength(1);
  expect(signals[0]?.aborted).toBe(false);
  release();
  expect(await waiting).toEqual({ accessToken: 'at-new', model: 'gpt-4.1' });
});

it('ends a stalled renewal at its deadline and lets the next question try again', async () => {
  await seedConnection({
    userId: 'cg-ana',
    refreshToken: 'rt-stall',
    accessToken: 'at-stall',
    accessExpiresAt: new Date(Date.now() - 1000),
  });
  let calls = 0;
  let seen: AbortSignal | undefined;
  extraHandler = (url, init) => {
    if (url !== `${AUTH}/api/accounts/oauth/token`) return undefined;
    calls += 1;
    if (calls > 1)
      return json({ access_token: 'at-next', refresh_token: 'rt-next', expires_in: 3600 });
    const signal = init?.signal ?? undefined;
    seen = signal;
    return new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason));
    });
  };
  const who = { id: 'cg-ana', orgId: ORG };
  await expect(credentialFor(who)).rejects.toMatchObject({ code: 'unreachable' });
  expect(seen?.aborted).toBe(true);
  expect(await credentialFor(who)).toEqual({ accessToken: 'at-next', model: 'gpt-4.1' });
  expect(calls).toBe(2);
});

it('deletes the credential when OpenAI stalls on revocation, reporting it unconfirmed', async () => {
  await seedConnection({ userId: 'cg-ana', refreshToken: 'rt-stall', accessToken: 'at-stall' });
  let seen: AbortSignal | undefined;
  extraHandler = (url, init) => {
    if (url !== `${AUTH}/api/accounts/oauth/revoke`) return undefined;
    const signal = init?.signal ?? undefined;
    seen = signal;
    return new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason));
    });
  };
  const res = await call('DELETE', '/v1/ask-panel/connection', { cookie: ana });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ revoked: false });
  expect(seen?.aborted).toBe(true);
  expect(await rowsOf('cg-ana')).toHaveLength(0);
});

it('disconnects with revocation confirmation and reports an unconfirmed revocation', async () => {
  await seedConnection({ userId: 'cg-ana', refreshToken: 'rt-ana', accessToken: 'at-ana' });
  await seedConnection({ userId: 'cg-ben', refreshToken: 'rt-ben', accessToken: 'at-ben' });
  const revoked: string[] = [];
  extraHandler = (url, init) => {
    if (url !== `${AUTH}/api/accounts/oauth/revoke`) return undefined;
    const form = new URLSearchParams(String(init?.body));
    revoked.push(`${form.get('token')}:${form.get('client_id')}`);
    return new Response('', { status: 200 });
  };
  const gone = await call('DELETE', '/v1/ask-panel/connection', { cookie: ana });
  expect(gone.status).toBe(200);
  expect(await gone.json()).toEqual({ revoked: true });
  expect(revoked).toEqual(['rt-ana:oaiapp_cg-ana']);
  const rows = await allRows();
  expect(rows.map((row) => row.userId)).toEqual(['cg-ben']);
  expect((await call('DELETE', '/v1/ask-panel/connection', { cookie: ana })).status).toBe(404);
  expect(
    await (await call('GET', '/v1/ask-panel/connection', { cookie: ben })).json(),
  ).toMatchObject({
    connected: true,
  });

  await seedConnection({ userId: 'cg-ana', refreshToken: 'rt-ana2' });
  extraHandler = (url) => {
    if (url === `${AUTH}/api/accounts/oauth/revoke`) return new Response('', { status: 500 });
    return undefined;
  };
  const unconfirmed = await call('DELETE', '/v1/ask-panel/connection', { cookie: ana });
  expect(unconfirmed.status).toBe(200);
  expect(await unconfirmed.json()).toEqual({ revoked: false });
  expect(await rowsOf('cg-ana')).toHaveLength(0);
  const rowsAudit = await db.select().from(audit);
  expect(rowsAudit).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        action: 'assistant.disconnect',
        actorId: 'cg-ana',
        detail: expect.objectContaining({ revoked: false }),
      }),
    ]),
  );
  expect(JSON.stringify(rowsAudit)).not.toContain('rt-ana2');
});

it('sends nothing to OpenAI while the assistant is switched off', async () => {
  await call('PUT', '/v1/settings', { cookie: ana, body: { assistantEnabled: false } });
  await seedConnection({ userId: 'cg-ana', accessToken: 'at-live' });
  let providerCalls = 0;
  const factory = createChatGptAssistant(
    (person) => credentialFor({ id: person.id, orgId: person.orgId ?? ORG }),
    async () => {
      providerCalls += 1;
      return new Response('', { status: 200 });
    },
  );
  const base = ports.deps();
  vi.spyOn(ports, 'deps').mockReturnValue({ ...base, assistant: factory });
  const res = await call('POST', '/v1/ask-panel/ask', {
    cookie: ana,
    body: { question: 'Which units are moving?', confirmed: true },
  });
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ code: 'THE_ASSISTANT_IS_OFF' });
  expect(providerCalls).toBe(0);
});

it('answers the four provider outcomes without trying another provider', async () => {
  await call('PUT', '/v1/settings', { cookie: ana, body: { assistantEnabled: true } });
  await seedConnection({ userId: 'cg-ana', accessToken: 'at-live', model: 'gpt-4.1' });
  const base = ports.deps();
  const spy = vi.spyOn(ports, 'deps');
  try {
    const cases: [number, string, RegExp, number][] = [
      [409, 'ACCESS_REVOKED', /no longer valid/, 401],
      [409, 'PLAN_NOT_ELIGIBLE', /not eligible/, 403],
      [409, 'USAGE_EXHAUSTED', /usage is exhausted/, 429],
      [502, 'UNREACHABLE', /could not be reached/, 503],
    ];
    for (const [status, code, error, upstream] of cases) {
      const seen: RequestInit[] = [];
      const factory = createChatGptAssistant(
        (person) => credentialFor({ id: person.id, orgId: person.orgId ?? ORG }),
        async (_url, init) => {
          seen.push(init!);
          return new Response('{}', { status: upstream });
        },
      );
      spy.mockReturnValue({ ...base, assistant: factory });
      const res = await call('POST', '/v1/ask-panel/ask', {
        cookie: ana,
        body: { question: 'Which units are moving?', confirmed: true },
      });
      expect(res.status).toBe(status);
      expect(await res.json()).toMatchObject({ code, error: expect.stringMatching(error) });
      expect(seen).toHaveLength(1);
      expect(seen[0]!.headers).toMatchObject({ authorization: 'Bearer at-live' });
      expect(JSON.parse(String(seen[0]!.body))).toMatchObject({
        model: 'gpt-4.1',
        store: false,
        stream: true,
      });
    }

    const offline = createChatGptAssistant(
      (person) => credentialFor({ id: person.id, orgId: person.orgId ?? ORG }),
      async () => {
        throw new TypeError('offline');
      },
    );
    spy.mockReturnValue({ ...base, assistant: offline });
    const down = await call('POST', '/v1/ask-panel/ask', {
      cookie: ana,
      body: { question: 'Which units are moving?', confirmed: true },
    });
    expect(down.status).toBe(502);
    expect(await down.json()).toMatchObject({ code: 'UNREACHABLE' });

    let unconnectedCalls = 0;
    const unconnected = createChatGptAssistant(
      (person) => credentialFor({ id: person.id, orgId: person.orgId ?? ORG }),
      async () => {
        unconnectedCalls += 1;
        return new Response('', { status: 200 });
      },
    );
    spy.mockReturnValue({ ...base, assistant: unconnected });
    const none = await call('POST', '/v1/ask-panel/ask', {
      cookie: ben,
      body: { question: 'Which units are moving?', confirmed: true },
    });
    expect(none.status).toBe(409);
    expect(await none.json()).toMatchObject({ code: 'NOT_CONNECTED' });
    expect(unconnectedCalls).toBe(0);

    const rowsAudit = await db.select().from(audit);
    expect(JSON.stringify(rowsAudit)).not.toContain('at-live');
  } finally {
    spy.mockRestore();
  }
});

it('refuses a ChatGPT handoff on an install that serves several organisations', async () => {
  const base = ports.deps();
  const spy = vi.spyOn(ports, 'deps').mockReturnValue({ ...base, org: undefined });
  try {
    const res = await call('POST', '/v1/device', {
      body: { client: 'routly-cli', purpose: 'chatgpt' },
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: expect.stringContaining('several organisations'),
    });
  } finally {
    spy.mockRestore();
  }
});

it('reports a connection status only for one person, never another’s', async () => {
  const seeded = await seedConnection({ userId: 'cg-ana', email: 'ana@example.com' });
  const mine = await connectionStatus({ id: 'cg-ana', orgId: ORG });
  expect(mine).toMatchObject({
    connected: true,
    account: 'ana@example.com',
    model: 'gpt-4.1',
  });
  expect(seeded.id).toEqual(expect.any(String));
  expect(await connectionStatus({ id: 'cg-ben', orgId: ORG })).toMatchObject({
    connected: false,
    account: null,
  });
});
