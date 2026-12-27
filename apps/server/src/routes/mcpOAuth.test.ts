// A connected app speaking to /v1/mcp with an OAuth access token: the grant names the person and
// the app, the person's role is read fresh at each call, a read-only app is refused a write with
// the 403 scope challenge the MCP authorization rules ask for, and a token minted for another
// resource opens nothing here.

import { MCP_TOOLS } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { deps } = await import('../ports/index.js');
const { db } = await import('../db/client.js');
const { ORG, audit, oauthClient, oauthGrant, toolCall, user } = await import('../db/schema.js');
const { restoreOrganization } = await import('../domain/settings/index.js');
const { hashPassword } = await import('../auth/password.js');
const { pkceChallenge, resolveOAuthAccess } = await import('../access/oauthToken.js');
const { revokeGrant } = await import('../access/oauthGrant.js');
const { buildApp } = await import('../app.js');

const app = buildApp(deps());
const PASSWORD = 'correct horse battery staple';

const ORIGIN = 'https://localhost:5181';
const LOCAL = { host: 'localhost:5181', 'x-forwarded-proto': 'https' };
const CLIENT_ID = 'https://chat.example.com/client.json';
const REDIRECT = 'https://chat.example.com/cb';
const RESOURCE = `${ORIGIN}/v1/mcp`;
const VERIFIER = 'a-verifier-long-enough-for-pkce-0123456789abcdefghij';
const CHALLENGE = pkceChallenge(VERIFIER);
const TOKEN_FORM = 'application/x-www-form-urlencoded';
const METADATA = `${ORIGIN}/.well-known/oauth-protected-resource/v1/mcp`;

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
  const id = `u-mcp-${seq}`;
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

interface TokenPair {
  access_token: string;
  refresh_token: string;
  scope: string;
}

/// A live pair from the real consent flow: the app asks, the person allows, the code is exchanged.
async function connectApp(
  me: { id: string; cookie: string },
  access: 'read' | 'write',
): Promise<TokenPair> {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    scope: `${access} offline_access`,
    state: 'state-1',
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    resource: RESOURCE,
  });
  const asked = await app.request(`/v1/oauth/request?${query}`, {
    headers: { ...LOCAL, cookie: me.cookie },
  });
  expect(asked.status).toBe(200);
  const { pending } = (await asked.json()) as { pending: string };
  const decided = await app.request('/v1/oauth/consent', {
    method: 'POST',
    headers: { ...LOCAL, 'content-type': 'application/json', cookie: me.cookie },
    body: JSON.stringify({ pending, decision: 'allow', access }),
  });
  expect(decided.status).toBe(200);
  const { redirect } = (await decided.json()) as { redirect: string };
  const code = new URL(redirect).searchParams.get('code') ?? '';
  const res = await app.request('/v1/oauth/token', {
    method: 'POST',
    headers: { ...LOCAL, 'content-type': TOKEN_FORM },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: CLIENT_ID,
      code,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      resource: RESOURCE,
    }).toString(),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as TokenPair;
}

const speak = (token: string | null, message: unknown, headers: Record<string, string> = {}) =>
  app.request('/v1/mcp', {
    method: 'POST',
    headers: {
      ...LOCAL,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify(message),
  });

type Json = {
  result?: {
    tools?: { name: string; _meta?: { securitySchemes?: unknown } }[];
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    contents?: { text?: string }[];
    _meta?: Record<string, unknown>;
  };
  error?: unknown;
};

const call = (
  token: string | null,
  name: string,
  args: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) =>
  speak(
    token,
    {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name, arguments: args },
    },
    headers,
  );

it('lets a connected app read and refuses a read-only app writing with the scope challenge', async () => {
  const me = await signedIn('owner');
  const pair = await connectApp(me, 'read');

  const listed = await speak(pair.access_token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  expect(listed.status).toBe(200);
  const tools = ((await listed.json()) as Json).result?.tools ?? [];
  expect(tools.map((tool) => tool.name)).toEqual(MCP_TOOLS.map((tool) => tool.name));
  /// A chat app reads which tools need the write scope before it calls one.
  for (const tool of tools) {
    const asks = MCP_TOOLS.find((one) => one.name === tool.name)?.writes;
    expect(tool._meta?.securitySchemes, tool.name).toEqual([
      { type: 'oauth2', scopes: [asks ? 'write' : 'read'] },
    ]);
  }

  const read = await call(pair.access_token, 'list_alerts');
  expect(read.status).toBe(200);
  const readBack = (await read.json()) as Json;
  expect(readBack.result?.isError, JSON.stringify(readBack)).toBeFalsy();

  /// The token is live and its person may write; only the access approved at consent is too narrow.
  /// RFC 6750 asks for 403 with `insufficient_scope`, and the tool result carries the same
  /// challenge in `_meta` for clients that read the body.
  const write = await call(pair.access_token, 'update_settings', { fleetName: 'OAuth Fleet' });
  expect(write.status).toBe(403);
  const header = write.headers.get('www-authenticate') ?? '';
  expect(header).toContain('Bearer');
  expect(header).toContain('error="insufficient_scope"');
  expect(header).toContain('scope="write"');
  expect(header).toContain(`resource_metadata="${METADATA}"`);
  const refused = (await write.json()) as Json;
  expect(refused.result?.isError).toBe(true);
  expect(refused.result?.structuredContent).toMatchObject({ code: 'insufficient_scope' });
  expect(refused.result?._meta?.['mcp/www_authenticate']).toEqual([header]);
});

it('answers a call with no credential with the sign-in challenge, in the header and the result', async () => {
  const res = await call(null, 'update_settings', { fleetName: 'OAuth Fleet' });
  expect(res.status).toBe(401);
  /// RFC 6750 §3.1: nothing was presented, so the challenge carries no error code or description,
  /// only the metadata document that says how to authenticate.
  const header = res.headers.get('www-authenticate') ?? '';
  expect(header).toBe(`Bearer resource_metadata="${METADATA}"`);
  const refused = (await res.json()) as Json;
  expect(refused.result?.isError).toBe(true);
  expect(refused.result?.structuredContent).toMatchObject({ code: 'no_key' });
  expect(refused.result?._meta?.['mcp/www_authenticate']).toEqual([header]);
});

it('keeps the sign-in challenge on a resource read refused for want of a credential', async () => {
  const res = await speak(null, {
    jsonrpc: '2.0',
    id: 4,
    method: 'resources/read',
    params: { uri: 'routly://unit/any' },
  });
  expect(res.status).toBe(401);
  const header = res.headers.get('www-authenticate') ?? '';
  expect(header).toBe(`Bearer resource_metadata="${METADATA}"`);
  const refused = (await res.json()) as Json;
  expect(refused.result?._meta?.['mcp/www_authenticate']).toEqual([header]);
  expect(JSON.parse(refused.result?.contents?.[0]?.text ?? '{}')).toMatchObject({ code: 'no_key' });
});

it('lets an app the person allowed to change make a write and name it in the audit and receipt', async () => {
  const me = await signedIn('owner');
  const pair = await connectApp(me, 'write');
  expect(pair.scope).toBe('read write offline_access');
  const opened = await resolveOAuthAccess(pair.access_token);
  const grantId = opened && 'resolved' in opened ? opened.resolved.grant.id : '';

  /// Every scope a tool advertises is one the token carries, so a client checking `tools/list`
  /// against its token sees the read tools and the write tools it may call.
  const listed = await speak(pair.access_token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const tools = ((await listed.json()) as Json).result?.tools ?? [];
  const carries = new Set(pair.scope.split(' '));
  for (const tool of tools) {
    for (const scheme of (tool._meta?.securitySchemes ?? []) as { scopes: string[] }[]) {
      for (const scope of scheme.scopes) {
        expect(carries.has(scope), `${tool.name} wants ${scope}`).toBe(true);
      }
    }
  }

  const res = await call(
    pair.access_token,
    'update_settings',
    { fleetName: 'OAuth Fleet' },
    { 'x-routly-client': `Chat ${pair.access_token}` },
  );
  expect(res.status).toBe(200);
  const answered = (await res.json()) as Json;
  expect(answered.result?.isError, JSON.stringify(answered)).toBeFalsy();

  /// The deed is the app's, and the token pasted into the client header is not stored.
  const deeds = await db.select().from(audit).where(eq(audit.action, 'settings.write'));
  const deed = deeds.find(
    (row) => (row.detail as Record<string, unknown> | null)?.grantId === grantId,
  );
  expect(deed).toMatchObject({ actorName: 'Example Chat (app)', actorKind: 'agent' });
  expect(JSON.stringify(deed)).not.toContain(pair.access_token);
  expect((deed?.detail ?? {}) as Record<string, unknown>).toMatchObject({ client: 'Chat fsoa_…' });

  /// A retry under one idempotency key is kept against the grant, not just the tool's name.
  const made = await call(pair.access_token, 'save_alert', {
    name: 'Grant fatigue',
    level: 'critical',
    trigger: { kind: 'event', types: ['fatigue'] },
    actions: [{ kind: 'task', assignee: null, note: '' }],
    idempotencyKey: 'grant-1',
  });
  expect(made.status).toBe(200);
  const kept = (await made.json()) as Json;
  expect(kept.result?.isError, JSON.stringify(kept)).toBeFalsy();
  const receipts = await db
    .select({ id: toolCall.id })
    .from(toolCall)
    .where(eq(toolCall.id, `save_alert:${grantId}:grant-1`));
  expect(receipts).toHaveLength(1);
});

it('reads the person’s role at each call, so a demotion bites the next call', async () => {
  const me = await signedIn('owner');
  const pair = await connectApp(me, 'write');

  await db.update(user).set({ role: 'viewer' }).where(eq(user.id, me.id));

  const res = await call(pair.access_token, 'update_settings', {
    fleetName: 'OAuth Fleet',
    dryRun: true,
  });
  expect(res.status).toBe(200);
  const refused = (await res.json()) as Json;
  expect(refused.result?.isError).toBe(true);
  expect(refused.result?.structuredContent).toMatchObject({ code: 'not_allowed' });
});

it('refuses a token minted for another resource', async () => {
  const me = await signedIn('owner');
  const pair = await connectApp(me, 'read');

  /// The same install answers on two loopback ports; the grant names one of them.
  const res = await call(
    pair.access_token,
    'list_alerts',
    {},
    {
      host: 'localhost:5182',
      'x-forwarded-proto': 'https',
    },
  );
  expect(res.status).toBe(401);
  expect(res.headers.get('www-authenticate')).toContain('error="invalid_token"');
  expect(res.headers.get('www-authenticate')).toContain(
    'resource_metadata="https://localhost:5182/.well-known/oauth-protected-resource/v1/mcp"',
  );
  expect(await res.json()).toMatchObject({ error: expect.stringContaining('another resource') });
});

it('keeps a batch at 200, each refused message carrying its own challenge', async () => {
  const res = await speak(null, [
    {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'list_alerts', arguments: {} },
    },
    { jsonrpc: '2.0', id: 8, method: 'tools/list' },
  ]);
  expect(res.status).toBe(200);
  const body = (await res.json()) as Json[];
  expect(Array.isArray(body)).toBe(true);
  const refused = body.find((one) => one.result?.isError);
  expect(refused?.result?._meta?.['mcp/www_authenticate']).toEqual([
    `Bearer resource_metadata="${METADATA}"`,
  ]);
  expect(body.some((one) => (one.result?.tools?.length ?? 0) > 0)).toBe(true);
});

it('refuses an unknown or ended token with a 401 challenge naming the metadata', async () => {
  const unknown = await speak('fsoa_unknown', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  expect(unknown.status).toBe(401);
  const header = unknown.headers.get('www-authenticate') ?? '';
  expect(header).toContain('Bearer');
  expect(header).toContain('error="invalid_token"');
  expect(header).toContain(`resource_metadata="${METADATA}"`);
  expect((await unknown.json()) as { error?: string }).toEqual({
    error: expect.stringContaining('not known'),
  });

  const me = await signedIn('owner');
  const pair = await connectApp(me, 'read');
  const opened = await resolveOAuthAccess(pair.access_token);
  expect(opened && 'resolved' in opened).toBe(true);
  const grantId = opened && 'resolved' in opened ? opened.resolved.grant.id : '';
  await revokeGrant(grantId, me.id);

  const ended = await speak(pair.access_token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  expect(ended.status).toBe(401);
  expect(ended.headers.get('www-authenticate')).toContain('error="invalid_token"');
  expect(await ended.json()).toMatchObject({
    error: expect.stringContaining('connection was ended'),
  });
});

const postForm = (path: string, fields: Record<string, string>) =>
  app.request(path, {
    method: 'POST',
    headers: { ...LOCAL, 'content-type': TOKEN_FORM },
    body: new URLSearchParams(fields).toString(),
  });

it('walks one connection from consent through MCP reads, a refused write, refresh, and revocation', async () => {
  const me = await signedIn('owner');
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    scope: 'read offline_access',
    state: 'walk-1',
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    resource: RESOURCE,
  });
  const asked = await app.request(`/v1/oauth/request?${query}`, {
    headers: { ...LOCAL, cookie: me.cookie },
  });
  expect(asked.status).toBe(200);
  const { pending } = (await asked.json()) as { pending: string };
  const decided = await app.request('/v1/oauth/consent', {
    method: 'POST',
    headers: { ...LOCAL, 'content-type': 'application/json', cookie: me.cookie },
    body: JSON.stringify({ pending, decision: 'allow', access: 'read' }),
  });
  expect(decided.status).toBe(200);
  const { redirect } = (await decided.json()) as { redirect: string };
  const code = new URL(redirect).searchParams.get('code') ?? '';
  const exchanged = await postForm('/v1/oauth/token', {
    grant_type: 'authorization_code',
    client_id: CLIENT_ID,
    code,
    redirect_uri: REDIRECT,
    code_verifier: VERIFIER,
    resource: RESOURCE,
  });
  expect(exchanged.status).toBe(200);
  const pair = (await exchanged.json()) as TokenPair;

  const read = await call(pair.access_token, 'list_alerts');
  expect(read.status).toBe(200);
  expect(((await read.json()) as Json).result?.isError).toBeFalsy();

  const write = await call(pair.access_token, 'update_settings', { fleetName: 'OAuth Fleet' });
  expect(write.status).toBe(403);
  expect(write.headers.get('www-authenticate')).toContain('error="insufficient_scope"');
  expect(((await write.json()) as Json).result?.structuredContent).toMatchObject({
    code: 'insufficient_scope',
  });

  const refreshed = await postForm('/v1/oauth/token', {
    grant_type: 'refresh_token',
    client_id: CLIENT_ID,
    refresh_token: pair.refresh_token,
    resource: RESOURCE,
  });
  expect(refreshed.status).toBe(200);
  const next = (await refreshed.json()) as TokenPair;
  expect(next.access_token).not.toBe(pair.access_token);
  const again = await call(next.access_token, 'list_alerts');
  expect(again.status).toBe(200);
  expect(((await again.json()) as Json).result?.isError).toBeFalsy();

  const revoked = await postForm('/v1/oauth/revoke', {
    token: next.refresh_token,
    client_id: CLIENT_ID,
  });
  expect(revoked.status).toBe(200);
  expect(await revoked.json()).toEqual({ ok: true });
  for (const token of [pair.access_token, next.access_token]) {
    const ended = await call(token, 'list_alerts');
    expect(ended.status).toBe(401);
    const header = ended.headers.get('www-authenticate') ?? '';
    expect(header).toContain('error="invalid_token"');
    expect(await ended.json()).toMatchObject({
      error: expect.stringContaining('connection was ended'),
    });
  }
});

it('ends a removed person’s connection and audits it under the app', async () => {
  const admin = await signedIn('owner');
  const member = await signedIn('viewer');
  const pair = await connectApp(member, 'read');
  const opened = await resolveOAuthAccess(pair.access_token);
  const grantId = opened && 'resolved' in opened ? opened.resolved.grant.id : '';

  const removed = await app.request(`/v1/users/${member.id}`, {
    method: 'DELETE',
    headers: { ...LOCAL, cookie: admin.cookie },
  });
  expect(removed.status).toBe(200);
  expect(await db.select().from(oauthGrant).where(eq(oauthGrant.userId, member.id))).toEqual([]);
  const ended = await call(pair.access_token, 'list_alerts');
  expect(ended.status).toBe(401);
  expect(ended.headers.get('www-authenticate')).toContain('error="invalid_token"');

  const rows = await db.select().from(audit).where(eq(audit.action, 'oauth.revoke'));
  const deed = rows.find((row) => row.target === grantId);
  expect(deed).toMatchObject({ actorId: admin.id, target: grantId });
  expect(deed?.detail).toMatchObject({
    app: 'Example Chat',
    clientId: CLIENT_ID,
    personRemoved: member.id,
  });
});

it('ends every connection when the organization is deleted, naming each person, and a restore does not revive it', async () => {
  const deleter = await signedIn('owner');
  const owner = await signedIn('owner');
  const viewer = await signedIn('viewer');
  const ownerPair = await connectApp(owner, 'read');
  const viewerPair = await connectApp(viewer, 'read');
  const openedOwner = await resolveOAuthAccess(ownerPair.access_token);
  const openedViewer = await resolveOAuthAccess(viewerPair.access_token);
  const ownerGrantId =
    openedOwner && 'resolved' in openedOwner ? openedOwner.resolved.grant.id : '';
  const viewerGrantId =
    openedViewer && 'resolved' in openedViewer ? openedViewer.resolved.grant.id : '';
  expect((await call(ownerPair.access_token, 'list_alerts')).status).toBe(200);
  expect((await call(viewerPair.access_token, 'list_alerts')).status).toBe(200);

  const deleted = await app.request('/v1/settings/organization', {
    method: 'DELETE',
    headers: { ...LOCAL, 'content-type': 'application/json', cookie: deleter.cookie },
    body: JSON.stringify({ name: 'Routly Core' }),
  });
  expect(deleted.status).toBe(200);
  expect(await deleted.json()).toEqual({ ok: true });
  expect((await call(ownerPair.access_token, 'list_alerts')).status).toBe(401);
  expect((await call(viewerPair.access_token, 'list_alerts')).status).toBe(401);
  const [ownerGrant] = await db.select().from(oauthGrant).where(eq(oauthGrant.id, ownerGrantId));
  const [viewerGrant] = await db.select().from(oauthGrant).where(eq(oauthGrant.id, viewerGrantId));
  expect(ownerGrant?.revokedAt).toBeInstanceOf(Date);
  expect(viewerGrant?.revokedAt).toBeInstanceOf(Date);
  const rows = await db.select().from(audit).where(eq(audit.action, 'oauth.revoke'));
  for (const [grantId, grant, personId] of [
    [ownerGrantId, ownerGrant, owner.id],
    [viewerGrantId, viewerGrant, viewer.id],
  ] as const) {
    const deed = rows.find((row) => row.target === grantId);
    expect(deed).toMatchObject({ actorId: deleter.id, target: grantId });
    expect(deed?.detail).toMatchObject({
      app: 'Example Chat',
      organizationDeleted: true,
      owner: personId,
      revokedAt: grant?.revokedAt?.toISOString(),
    });
  }

  expect(await restoreOrganization(ORG)).toEqual({ name: expect.any(String) });
  const revived = await call(ownerPair.access_token, 'list_alerts');
  expect(revived.status).toBe(401);
  expect(revived.headers.get('www-authenticate')).toContain('error="invalid_token"');
  expect(await revived.json()).toMatchObject({
    error: expect.stringContaining('connection was ended'),
  });
});
