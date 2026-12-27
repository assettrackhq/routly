// OAuth grants, codes and tokens: opaque secrets stored hashed, codes single use and short-lived,
// refresh rotated with reuse ending the whole grant, and resolution asking the person's role and
// organisation as they stand at the call.
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { acrossOrgs, withOrg } = await import('../db/org.js');
const { oauthCode, oauthGrant, oauthToken, organization, user } = await import('../db/schema.js');
const { limits } = await import('../config/limits.js');
const { createGrant, revokeGrant } = await import('./oauthGrant.js');
const {
  ACCESS_PREFIX,
  CODE_PREFIX,
  REFRESH_PREFIX,
  issueAuthorizationCode,
  pkceChallenge,
  redeemAuthorizationCode,
  resolveOAuthAccess,
  revokeOAuthToken,
  rotateRefreshToken,
} = await import('./oauthToken.js');

const RESOURCE = 'https://fleet.example.com/v1/mcp';
const CLIENT = { id: 'https://chat.example.com/client.json', name: 'Chat' };
const REDIRECT = 'https://chat.example.com/cb';
const VERIFIER = 'a-verifier-long-enough-for-pkce-0123456789abcdefghij';
const sha = (secret: string) => createHash('sha256').update(secret).digest('hex');

let seq = 0;
async function person(role: 'owner' | 'viewer' = 'owner', org?: string) {
  seq += 1;
  const id = `u-oauth-${seq}`;
  const insert = () =>
    db
      .insert(user)
      .values({ id, email: `${id}@example.com`, name: `Person ${seq}`, role, passwordHash: 'x' })
      .returning();
  return (await (org ? withOrg(org, insert) : insert()))[0]!;
}

async function newOrg(): Promise<string> {
  seq += 1;
  const id = `org-oauth-${seq}`;
  await acrossOrgs(() => db.insert(organization).values({ id, name: id }));
  return id;
}

interface Made {
  access?: 'read' | 'write';
  client?: { id: string; name: string };
  resource?: string;
  org?: string;
}

async function granted(ownerId: string, opts: Made = {}) {
  const work = () =>
    createGrant(
      { id: ownerId },
      {
        client: opts.client ?? CLIENT,
        resource: opts.resource ?? RESOURCE,
        access: opts.access ?? 'read',
      },
    );
  const made = opts.org ? await withOrg(opts.org, work) : await work();
  if ('error' in made) throw new Error(made.error);
  return made.grant;
}

async function codeFor(
  grant: { id: string },
  redirectUri = REDIRECT,
  verifier = VERIFIER,
): Promise<string> {
  const made = await issueAuthorizationCode({
    grantId: grant.id,
    redirectUri,
    codeChallenge: pkceChallenge(verifier),
  });
  if ('error' in made) throw new Error(made.error);
  return made.code;
}

async function tokensFor(ownerId: string, opts: Made = {}) {
  const grant = await granted(ownerId, opts);
  const code = opts.org
    ? await withOrg(opts.org, () => codeFor(grant, REDIRECT, VERIFIER))
    : await codeFor(grant, REDIRECT, VERIFIER);
  const redeemed = await redeemAuthorizationCode({
    code,
    redirectUri: REDIRECT,
    codeVerifier: VERIFIER,
    clientId: grant.clientId,
    resource: grant.resource,
  });
  if ('error' in redeemed) throw new Error(redeemed.error);
  return redeemed;
}

it('keeps codes and tokens only as SHA-256, with a prefix that names their kind', async () => {
  const me = await person();
  const grant = await granted(me.id);
  const code = await codeFor(grant);
  expect(code.startsWith(CODE_PREFIX)).toBe(true);
  const redeemed = await redeemAuthorizationCode({
    code,
    redirectUri: REDIRECT,
    codeVerifier: VERIFIER,
    clientId: grant.clientId,
    resource: grant.resource,
  });
  if ('error' in redeemed) throw new Error(redeemed.error);
  expect(redeemed.accessToken.startsWith(ACCESS_PREFIX)).toBe(true);
  expect(redeemed.refreshToken.startsWith(REFRESH_PREFIX)).toBe(true);

  const secrets = [code, redeemed.accessToken, redeemed.refreshToken];
  const rows = await db.select().from(oauthToken).where(eq(oauthToken.grantId, grant.id));
  const codes = await db.select().from(oauthCode).where(eq(oauthCode.grantId, grant.id));
  const stored = JSON.stringify({ rows, codes });
  for (const secret of secrets) expect(stored).not.toContain(secret);
  expect(codes[0]?.hash).toBe(sha(code));
  expect(rows.map((one) => one.hash).sort()).toEqual(
    [sha(redeemed.accessToken), sha(redeemed.refreshToken)].sort(),
  );
  expect(rows.map((one) => one.kind).sort()).toEqual(['access', 'refresh']);
});

it('spends a code once and ends the grant when it is presented again', async () => {
  const me = await person();
  const grant = await granted(me.id);
  const code = await codeFor(grant);
  const input = {
    code,
    redirectUri: REDIRECT,
    codeVerifier: VERIFIER,
    clientId: grant.clientId,
    resource: grant.resource,
  };
  const first = await redeemAuthorizationCode(input);
  if ('error' in first) throw new Error(first.error);
  expect(await redeemAuthorizationCode(input)).toEqual({ error: 'invalid_grant' });

  const row = (await db.select().from(oauthGrant).where(eq(oauthGrant.id, grant.id)))[0];
  expect(row?.revokedAt).toBeInstanceOf(Date);
  expect(await resolveOAuthAccess(first.accessToken)).toEqual({ unresolved: 'revoked' });
  expect(
    await rotateRefreshToken({
      refreshToken: first.refreshToken,
      clientId: grant.clientId,
      resource: grant.resource,
    }),
  ).toEqual({ error: 'invalid_grant' });
});

it('refuses a wrong redirect URI, verifier, client, resource or expired code without spending it', async () => {
  const me = await person();
  const grant = await granted(me.id);
  const code = await codeFor(grant);
  const good = {
    code,
    redirectUri: REDIRECT,
    codeVerifier: VERIFIER,
    clientId: grant.clientId,
    resource: grant.resource,
  };
  /// A redirect URI that differs by one character is still a different URI.
  expect(await redeemAuthorizationCode({ ...good, redirectUri: `${REDIRECT}x` })).toEqual({
    error: 'invalid_grant',
  });
  expect(await redeemAuthorizationCode({ ...good, codeVerifier: `${VERIFIER}x` })).toEqual({
    error: 'invalid_grant',
  });
  expect(
    await redeemAuthorizationCode({
      ...good,
      clientId: 'https://elsewhere.example.com/client.json',
    }),
  ).toEqual({ error: 'invalid_grant' });
  expect(
    await redeemAuthorizationCode({ ...good, resource: 'https://fleet.example.com/other' }),
  ).toEqual({ error: 'invalid_grant' });

  const spent = (
    await db
      .select()
      .from(oauthCode)
      .where(eq(oauthCode.hash, sha(code)))
  )[0];
  expect(spent?.usedAt).toBeNull();
  expect(await redeemAuthorizationCode(good)).toMatchObject({
    accessToken: expect.any(String),
    refreshToken: expect.any(String),
  });

  const late = await granted(me.id);
  const stale = await codeFor(late);
  await db
    .update(oauthCode)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(oauthCode.hash, sha(stale)));
  expect(
    await redeemAuthorizationCode({
      code: stale,
      redirectUri: REDIRECT,
      codeVerifier: VERIFIER,
      clientId: late.clientId,
      resource: late.resource,
    }),
  ).toEqual({ error: 'invalid_grant' });
  expect(
    (await db.select().from(oauthGrant).where(eq(oauthGrant.id, late.id)))[0]?.revokedAt,
  ).toBeNull();
});

it('rotates a refresh token and ends the grant when the old one is presented again', async () => {
  const me = await person();
  const first = await tokensFor(me.id);
  const rotated = await rotateRefreshToken({
    refreshToken: first.refreshToken,
    clientId: first.grant.clientId,
    resource: first.grant.resource,
  });
  if ('error' in rotated) throw new Error(rotated.error);
  expect(rotated.accessToken).not.toBe(first.accessToken);
  expect(rotated.refreshToken).not.toBe(first.refreshToken);
  expect(await resolveOAuthAccess(rotated.accessToken)).toMatchObject({
    resolved: { grant: { id: first.grant.id } },
  });

  const old = (
    await db
      .select()
      .from(oauthToken)
      .where(eq(oauthToken.hash, sha(first.refreshToken)))
  )[0];
  expect(old?.rotatedAt).toBeInstanceOf(Date);

  expect(
    await rotateRefreshToken({
      refreshToken: first.refreshToken,
      clientId: first.grant.clientId,
      resource: first.grant.resource,
    }),
  ).toEqual({ error: 'invalid_grant' });
  const grant = (await db.select().from(oauthGrant).where(eq(oauthGrant.id, first.grant.id)))[0];
  expect(grant?.revokedAt).toBeInstanceOf(Date);
  expect(await resolveOAuthAccess(rotated.accessToken)).toEqual({ unresolved: 'revoked' });
  expect(
    await rotateRefreshToken({
      refreshToken: rotated.refreshToken,
      clientId: first.grant.clientId,
      resource: first.grant.resource,
    }),
  ).toEqual({ error: 'invalid_grant' });
});

it('refuses a refresh token that has expired or belongs to another client or resource', async () => {
  const me = await person();
  const pair = await tokensFor(me.id);
  const wrongClient = await rotateRefreshToken({
    refreshToken: pair.refreshToken,
    clientId: 'https://other.example.com/client.json',
    resource: pair.grant.resource,
  });
  expect(wrongClient).toEqual({ error: 'invalid_grant' });
  const wrongResource = await rotateRefreshToken({
    refreshToken: pair.refreshToken,
    clientId: pair.grant.clientId,
    resource: 'https://fleet.example.com/v1/mcp/other',
  });
  expect(wrongResource).toEqual({ error: 'invalid_grant' });
  expect(
    await rotateRefreshToken({
      refreshToken: pair.refreshToken,
      clientId: pair.grant.clientId,
      resource: pair.grant.resource,
    }),
  ).toMatchObject({ accessToken: expect.any(String), refreshToken: expect.any(String) });

  const late = await tokensFor(me.id);
  await db
    .update(oauthToken)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(and(eq(oauthToken.hash, sha(late.refreshToken)), eq(oauthToken.kind, 'refresh')));
  expect(
    await rotateRefreshToken({
      refreshToken: late.refreshToken,
      clientId: late.grant.clientId,
      resource: late.grant.resource,
    }),
  ).toEqual({ error: 'invalid_grant' });
});

it('resolves an access token with the person’s role at the call, and stops with the person or organisation', async () => {
  const me = await person('owner');
  const pair = await tokensFor(me.id, { access: 'write' });
  const read = await resolveOAuthAccess(pair.accessToken);
  expect(read).toMatchObject({
    resolved: {
      org: 'routly-core',
      grant: { id: pair.grant.id, access: 'write', clientName: 'Chat', resource: RESOURCE },
      user: { id: me.id, role: 'owner' },
    },
  });
  const stamped = read && 'resolved' in read ? read.resolved.grant.lastUsedAt : null;
  expect(stamped).toBeInstanceOf(Date);
  /// A second call inside the touch window leaves the stamp where it was.
  const again = await resolveOAuthAccess(pair.accessToken);
  const stampedAgain = again && 'resolved' in again ? again.resolved.grant.lastUsedAt : null;
  expect(stampedAgain?.getTime()).toBe(stamped?.getTime());

  await db.update(user).set({ role: 'viewer' }).where(eq(user.id, me.id));
  const demoted = await resolveOAuthAccess(pair.accessToken);
  expect(demoted).toMatchObject({ resolved: { user: { role: 'viewer' } } });

  await db.delete(user).where(eq(user.id, me.id));
  expect(await resolveOAuthAccess(pair.accessToken)).toEqual({ unresolved: 'unknown' });

  const org = await newOrg();
  const there = await person('owner', org);
  const theirs = await tokensFor(there.id, { org });
  expect(await resolveOAuthAccess(theirs.accessToken)).toMatchObject({
    resolved: { org, user: { id: there.id } },
  });
  await acrossOrgs(() =>
    db.update(organization).set({ deletedAt: new Date() }).where(eq(organization.id, org)),
  );
  expect(await resolveOAuthAccess(theirs.accessToken)).toEqual({ unresolved: 'unknown' });
});

it('refuses code exchange and refresh for a live grant once the organization is deleted', async () => {
  const org = await newOrg();
  const there = await person('owner', org);
  const coded = await granted(there.id, { org });
  const code = await withOrg(org, () => codeFor(coded));
  const pair = await tokensFor(there.id, { org });
  await acrossOrgs(() =>
    db.update(organization).set({ deletedAt: new Date() }).where(eq(organization.id, org)),
  );
  expect(
    await redeemAuthorizationCode({
      code,
      redirectUri: REDIRECT,
      codeVerifier: VERIFIER,
      clientId: coded.clientId,
      resource: coded.resource,
    }),
  ).toEqual({ error: 'invalid_grant' });
  expect(
    await rotateRefreshToken({
      refreshToken: pair.refreshToken,
      clientId: pair.grant.clientId,
      resource: pair.grant.resource,
    }),
  ).toEqual({ error: 'invalid_grant' });
});

it('refuses an access token past its life', async () => {
  const me = await person();
  const pair = await tokensFor(me.id);
  await db
    .update(oauthToken)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(oauthToken.hash, sha(pair.accessToken)));
  expect(await resolveOAuthAccess(pair.accessToken)).toEqual({ unresolved: 'expired' });
  expect(await resolveOAuthAccess(null)).toBeNull();
  expect(await resolveOAuthAccess('fsk_not-an-oauth-token')).toEqual({ unresolved: 'unknown' });
  expect(await resolveOAuthAccess(`${ACCESS_PREFIX}nope`)).toEqual({ unresolved: 'unknown' });
});

it('keeps a grant inside its organisation: another organisation cannot see or revoke it', async () => {
  const org = await newOrg();
  const there = await person('owner', org);
  const pair = await tokensFor(there.id, { org });
  expect(await resolveOAuthAccess(pair.accessToken)).toMatchObject({
    resolved: { org, grant: { id: pair.grant.id } },
  });
  expect(await db.select().from(oauthGrant).where(eq(oauthGrant.id, pair.grant.id))).toEqual([]);
  expect(await revokeGrant(pair.grant.id)).toBeNull();
  expect(await resolveOAuthAccess(pair.accessToken)).toMatchObject({
    resolved: { org, grant: { id: pair.grant.id } },
  });
  expect((await db.select().from(oauthGrant).where(eq(oauthGrant.id, pair.grant.id))).length).toBe(
    0,
  );
  const revoked = await withOrg(org, () => revokeGrant(pair.grant.id));
  expect(revoked?.revoked).toBe(true);
  expect(await resolveOAuthAccess(pair.accessToken)).toEqual({ unresolved: 'revoked' });
});

it('caps live grants per person and makes room when one is revoked', async () => {
  const me = await person();
  const ids: string[] = [];
  for (let n = 0; n < limits.oauth.grantsMost; n += 1) ids.push((await granted(me.id)).id);
  expect(
    await createGrant({ id: me.id }, { client: CLIENT, resource: RESOURCE, access: 'read' }),
  ).toEqual({ error: `at most ${limits.oauth.grantsMost} connected apps: disconnect one first` });

  const other = await person();
  const theirs = await granted(other.id);
  expect(await revokeGrant(ids[0]!, other.id)).toBeNull();
  expect(await revokeGrant(ids[0]!)).toMatchObject({ revoked: true });
  expect(await revokeGrant(ids[0]!)).toMatchObject({ revoked: false });
  expect((await revokeGrant(theirs.id, other.id))?.revoked).toBe(true);
  expect((await granted(me.id)).id).toEqual(expect.any(String));
});

it('revokes the grant behind a token for the revocation endpoint', async () => {
  const me = await person();
  const pair = await tokensFor(me.id);
  expect(await revokeOAuthToken(pair.accessToken)).toBe(true);
  expect(await resolveOAuthAccess(pair.accessToken)).toEqual({ unresolved: 'revoked' });
  expect(
    await rotateRefreshToken({
      refreshToken: pair.refreshToken,
      clientId: pair.grant.clientId,
      resource: pair.grant.resource,
    }),
  ).toEqual({ error: 'invalid_grant' });
  expect(await revokeOAuthToken(pair.refreshToken)).toBe(true);
  expect(await revokeOAuthToken('fsoa_unknown')).toBe(false);
  expect(await revokeOAuthToken('not-a-token')).toBe(false);
});
