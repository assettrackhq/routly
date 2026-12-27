// Account's connected apps, through the real app and its session guard: ownership and key-manager
// rights, row-level organisation isolation, the audit row, and the next MCP call after disconnect.
import { and, eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { acrossOrgs, withOrg } = await import('../db/org.js');
const { audit, oauthGrant, organization, user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { createGrant } = await import('../access/oauthGrant.js');
const { issueAuthorizationCode, pkceChallenge, redeemAuthorizationCode } = await import(
  '../access/oauthToken.js'
);
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const app = buildApp(deps());
const PASSWORD = 'correct horse battery staple';
const passwordHash = await hashPassword(PASSWORD);
const LOCAL = { host: 'localhost:5181', 'x-forwarded-proto': 'https' };
const CLIENT_ID = 'https://chat.example.com/client.json';
const REDIRECT = 'https://chat.example.com/cb';
const RESOURCE = 'https://localhost:5181/v1/mcp';
const VERIFIER = 'a-verifier-long-enough-for-pkce-0123456789abcdefghij';
let seq = 0;

async function signedIn(role: 'owner' | 'viewer' = 'viewer') {
  seq += 1;
  const id = `u-grants-${seq}`;
  const name = `${role === 'owner' ? 'Owner' : 'Person'} ${seq}`;
  const email = `${id}@example.com`;
  await db.insert(user).values({ id, email, name, role, passwordHash });
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  expect(res.status).toBe(200);
  return { id, name, cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] as string };
}

async function makeGrant(owner: { id: string }, appName = 'Example Chat') {
  const made = await createGrant(owner, {
    client: { id: CLIENT_ID, name: appName },
    resource: RESOURCE,
    access: 'read',
  });
  if ('error' in made) throw new Error(made.error);
  return made.grant;
}

async function connect(owner: { id: string }) {
  const grant = await makeGrant(owner);
  const issued = await issueAuthorizationCode({
    grantId: grant.id,
    redirectUri: REDIRECT,
    codeChallenge: pkceChallenge(VERIFIER),
  });
  if ('error' in issued) throw new Error(issued.error);
  const pair = await redeemAuthorizationCode({
    code: issued.code,
    redirectUri: REDIRECT,
    codeVerifier: VERIFIER,
    clientId: CLIENT_ID,
    resource: RESOURCE,
  });
  if ('error' in pair) throw new Error(pair.error);
  return { grant, accessToken: pair.accessToken };
}

const get = (path: string, cookie: string) => app.request(path, { headers: { cookie } });
const disconnect = (id: string, cookie: string) =>
  app.request(`/v1/oauth/grants/${id}`, { method: 'DELETE', headers: { cookie } });
const speak = (token: string) =>
  app.request('/v1/mcp', {
    method: 'POST',
    headers: {
      ...LOCAL,
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });

it('lists own grants, and every organisation grant with its person only to a key manager', async () => {
  const owner = await signedIn('owner');
  const viewer = await signedIn();
  const own = await makeGrant(owner);
  const other = await makeGrant(viewer, 'Fleet Assistant');
  await acrossOrgs(() => db.insert(organization).values({ id: 'grants-other', name: 'Other' }));
  const foreign = await withOrg('grants-other', async () => {
    await db.insert(user).values({
      id: 'grants-foreign-person',
      email: 'grants-foreign@example.com',
      name: 'Foreign Person',
      role: 'owner',
      passwordHash,
    });
    return makeGrant({ id: 'grants-foreign-person' }, 'Foreign App');
  });

  const ownBody = (await (await get('/v1/oauth/grants', owner.cookie)).json()) as {
    grants: Record<string, unknown>[];
  };
  expect(ownBody.grants).toHaveLength(1);
  expect(ownBody.grants[0]).toEqual({
    id: own.id,
    clientName: 'Example Chat',
    clientDomain: 'chat.example.com',
    person: { id: owner.id, name: owner.name },
    access: 'read',
    createdAt: expect.any(String),
    lastUsedAt: null,
  });

  const all = await get('/v1/oauth/grants/all', owner.cookie);
  expect(all.status).toBe(200);
  const allBody = (await all.json()) as { grants: { id: string; person: { name: string } }[] };
  expect(new Set(allBody.grants.map((grant) => grant.id))).toEqual(new Set([own.id, other.id]));
  expect(allBody.grants.find((grant) => grant.id === other.id)?.person.name).toBe(viewer.name);
  expect((await get('/v1/oauth/grants/all', viewer.cookie)).status).toBe(403);
  await expect((await get('/v1/oauth/grants', viewer.cookie)).json()).resolves.toEqual({
    grants: [expect.objectContaining({ id: other.id })],
  });

  expect((await disconnect(foreign.id, owner.cookie)).status).toBe(404);
  await withOrg('grants-other', async () => {
    expect(
      (await db.select().from(oauthGrant).where(eq(oauthGrant.id, foreign.id)))[0]?.revokedAt,
    ).toBeNull();
  });
});

it('lets only the owner or a key manager disconnect, and audits the app and its person', async () => {
  const owner = await signedIn('owner');
  const viewer = await signedIn();
  const grant = await makeGrant(viewer, 'Fleet Assistant');

  expect((await disconnect(grant.id, (await signedIn()).cookie)).status).toBe(404);
  const allowed = await disconnect(grant.id, owner.cookie);
  expect(allowed.status).toBe(200);
  expect(await allowed.json()).toEqual({ ok: true });
  const deed = (
    await db
      .select()
      .from(audit)
      .where(and(eq(audit.action, 'oauth.revoke'), eq(audit.target, grant.id)))
  )[0];
  expect(deed).toMatchObject({ actorId: owner.id, actorName: owner.name });
  expect(deed?.detail).toMatchObject({
    app: 'Fleet Assistant',
    clientId: CLIENT_ID,
    person: viewer.name,
    personId: viewer.id,
    access: 'read',
  });
});

it('stops the next MCP call when a person disconnects their own app', async () => {
  const me = await signedIn();
  const { grant, accessToken } = await connect(me);
  expect((await speak(accessToken)).status).toBe(200);

  expect((await disconnect(grant.id, me.cookie)).status).toBe(200);
  await expect((await get('/v1/oauth/grants', me.cookie)).json()).resolves.toEqual({ grants: [] });
  const ended = await speak(accessToken);
  expect(ended.status).toBe(401);
  expect(await ended.json()).toMatchObject({
    error: expect.stringContaining('connection was ended'),
  });
  expect(
    (
      await db
        .select()
        .from(audit)
        .where(and(eq(audit.action, 'oauth.revoke'), eq(audit.target, grant.id)))
    )[0]?.detail,
  ).toMatchObject({ app: 'Example Chat', person: me.name, personId: me.id });
});
