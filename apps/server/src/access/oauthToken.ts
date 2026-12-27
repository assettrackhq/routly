// The secrets behind an OAuth grant: short-lived single-use codes and opaque access and refresh
// tokens, kept as SHA-256 only so a stolen database is not a stolen sign-in. A used code or an
// already-rotated refresh token presented again ends the whole grant.
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { limits } from '../config/limits.js';
import { columns, db } from '../db/client.js';
import { acrossOrgs, withOrg } from '../db/org.js';
import {
  type OAuthGrant,
  oauthCode,
  oauthGrant,
  oauthToken,
  organization,
  user,
} from '../db/schema.js';
import { hashApiKey, PREFIX } from './apikey.js';
import type { Role } from './rbac.js';

/// Prefixes a secret scanner can find a pasted token by, and the server can tell an OAuth secret
/// from an API key by without looking further. All start with `fso_` and end in their kind.
export const CODE_PREFIX = 'fsoc_';
export const ACCESS_PREFIX = 'fsoa_';
export const REFRESH_PREFIX = 'fsor_';

/// 256 bits from the CSPRNG: there is nothing to guess and nothing to grind.
const mintSecret = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;

/// The same plain SHA-256 keys are hashed with: no password structure to attack, and no KDF cost on
/// every MCP call.
const digest = (secret: string) => hashApiKey(secret);

/// RFC 7636 S256: BASE64URL(SHA-256(ASCII(verifier))). The only challenge method this install accepts.
export const pkceChallenge = (verifier: string) =>
  createHash('sha256').update(verifier).digest('base64url');

export interface TokenPair {
  accessToken: string;
  accessExpiresAt: Date;
  refreshToken: string;
  refreshExpiresAt: Date;
}

/** What a failed exchange or rotation answers: one opaque code, never which check failed. */
export type TokenError = { error: 'invalid_grant' };

/// Two tokens under one grant: an access token for the MCP server and a refresh token to rotate.
async function mintTokens(grantId: string, now: Date): Promise<TokenPair> {
  const accessToken = mintSecret(ACCESS_PREFIX);
  const refreshToken = mintSecret(REFRESH_PREFIX);
  const accessExpiresAt = new Date(now.getTime() + limits.oauth.accessLife);
  const refreshExpiresAt = new Date(now.getTime() + limits.oauth.refreshLife);
  await db.insert(oauthToken).values([
    {
      hash: digest(accessToken),
      grantId,
      kind: 'access',
      createdAt: now,
      expiresAt: accessExpiresAt,
    },
    {
      hash: digest(refreshToken),
      grantId,
      kind: 'refresh',
      createdAt: now,
      expiresAt: refreshExpiresAt,
    },
  ]);
  return { accessToken, accessExpiresAt, refreshToken, refreshExpiresAt };
}

/** Hands the grant a single-use code bound to one redirect URI and one PKCE challenge. */
export async function issueAuthorizationCode(input: {
  grantId: string;
  redirectUri: string;
  codeChallenge: string;
}): Promise<{ code: string; expiresAt: Date } | TokenError> {
  const grant = (
    await db
      .select({ id: oauthGrant.id })
      .from(oauthGrant)
      .where(and(eq(oauthGrant.id, input.grantId), isNull(oauthGrant.revokedAt)))
  )[0];
  if (!grant) return { error: 'invalid_grant' };
  const code = mintSecret(CODE_PREFIX);
  const expiresAt = new Date(Date.now() + limits.oauth.codeLife);
  await db.insert(oauthCode).values({
    hash: digest(code),
    grantId: grant.id,
    redirectUri: input.redirectUri,
    codeChallenge: input.codeChallenge,
    expiresAt,
  });
  return { code, expiresAt };
}

export interface CodeExchange {
  code: string;
  redirectUri: string;
  codeVerifier: string;
  clientId: string;
  resource: string;
}

export type CodeRedeemed = ({ grant: OAuthGrant } & TokenPair) | TokenError;

/** Ends a grant by setting its revocation time; idempotent, for reuse and explicit revocation. */
async function revokeLocked(grant: OAuthGrant, now: Date): Promise<void> {
  if (grant.revokedAt) return;
  await db.update(oauthGrant).set({ revokedAt: now }).where(eq(oauthGrant.id, grant.id));
}

async function redeemLocked(hash: string, input: CodeExchange, now: Date): Promise<CodeRedeemed> {
  const code = (
    await db
      .select(columns(oauthCode))
      .from(oauthCode)
      .where(eq(oauthCode.hash, hash))
      .for('update')
  )[0];
  if (!code) return { error: 'invalid_grant' };
  const grant = (
    await db
      .select(columns(oauthGrant))
      .from(oauthGrant)
      .where(eq(oauthGrant.id, code.grantId))
      .for('update')
  )[0];
  if (!grant) return { error: 'invalid_grant' };
  /// A code is spent once. A second exchange is reuse, and the whole grant ends with it.
  if (code.usedAt) {
    await revokeLocked(grant, now);
    return { error: 'invalid_grant' };
  }
  if (grant.revokedAt || code.expiresAt <= now) return { error: 'invalid_grant' };
  if (code.redirectUri !== input.redirectUri) return { error: 'invalid_grant' };
  if (grant.clientId !== input.clientId || grant.resource !== input.resource) {
    return { error: 'invalid_grant' };
  }
  if (pkceChallenge(input.codeVerifier) !== code.codeChallenge) {
    return { error: 'invalid_grant' };
  }
  await db.update(oauthCode).set({ usedAt: now }).where(eq(oauthCode.hash, hash));
  const tokens = await mintTokens(grant.id, now);
  const touched = (
    await db
      .update(oauthGrant)
      .set({ lastUsedAt: now })
      .where(eq(oauthGrant.id, grant.id))
      .returning(columns(oauthGrant))
  )[0]!;
  return { grant: touched, ...tokens };
}

/**
 * Exchanges a code for an access and refresh token: exact redirect URI, exact client and resource,
 * PKCE S256, before the code's short life runs out. Runs without a session, so the code's own
 * organisation is found across organisations first and the rest runs in it.
 */
export async function redeemAuthorizationCode(input: CodeExchange): Promise<CodeRedeemed> {
  const hash = digest(input.code);
  const owner = (
    await acrossOrgs(() =>
      db.select({ orgId: oauthCode.orgId }).from(oauthCode).where(eq(oauthCode.hash, hash)),
    )
  )[0]?.orgId;
  if (!owner) return { error: 'invalid_grant' };
  return withOrg(owner, () => db.transaction(() => redeemLocked(hash, input, new Date())));
}

export interface RefreshExchange {
  refreshToken: string;
  clientId: string;
  resource: string;
}

export type RefreshRotated = ({ grant: OAuthGrant } & TokenPair) | TokenError;

async function rotateLocked(
  hash: string,
  input: RefreshExchange,
  now: Date,
): Promise<RefreshRotated> {
  const token = (
    await db
      .select(columns(oauthToken))
      .from(oauthToken)
      .where(eq(oauthToken.hash, hash))
      .for('update')
  )[0];
  if (token?.kind !== 'refresh') return { error: 'invalid_grant' };
  const grant = (
    await db
      .select(columns(oauthGrant))
      .from(oauthGrant)
      .where(eq(oauthGrant.id, token.grantId))
      .for('update')
  )[0];
  if (!grant) return { error: 'invalid_grant' };
  /// Already exchanged once: presenting it again is reuse, so the whole grant ends.
  if (token.rotatedAt) {
    await revokeLocked(grant, now);
    return { error: 'invalid_grant' };
  }
  if (grant.revokedAt || token.expiresAt <= now) return { error: 'invalid_grant' };
  if (grant.clientId !== input.clientId || grant.resource !== input.resource) {
    return { error: 'invalid_grant' };
  }
  await db.update(oauthToken).set({ rotatedAt: now }).where(eq(oauthToken.hash, hash));
  const tokens = await mintTokens(grant.id, now);
  const touched = (
    await db
      .update(oauthGrant)
      .set({ lastUsedAt: now })
      .where(eq(oauthGrant.id, grant.id))
      .returning(columns(oauthGrant))
  )[0]!;
  return { grant: touched, ...tokens };
}

/**
 * Rotates a refresh token into a fresh pair. The old refresh token is marked rotated in the same
 * transaction that mints the new pair, so two concurrent exchanges cannot both get one; the loser
 * sees a rotated token and ends the grant.
 */
export async function rotateRefreshToken(input: RefreshExchange): Promise<RefreshRotated> {
  const hash = digest(input.refreshToken);
  const owner = (
    await acrossOrgs(() =>
      db
        .select({ orgId: oauthToken.orgId })
        .from(oauthToken)
        .where(and(eq(oauthToken.hash, hash), eq(oauthToken.kind, 'refresh'))),
    )
  )[0]?.orgId;
  if (!owner) return { error: 'invalid_grant' };
  return withOrg(owner, () => db.transaction(() => rotateLocked(hash, input, new Date())));
}

/**
 * RFC 7009: ends the grant behind an access or refresh token. True when the token was found, even
 * when its grant was already dead; the route answers 200 either way. A `clientId` given names the
 * app asking, and only a token that app was issued ends its grant: another app's token is left
 * alone, and the route still answers 200 so it cannot probe tokens it does not hold.
 */
export async function revokeOAuthToken(token: string, clientId?: string): Promise<boolean> {
  const hash = digest(token);
  const owner = (
    await acrossOrgs(() =>
      db.select({ orgId: oauthToken.orgId }).from(oauthToken).where(eq(oauthToken.hash, hash)),
    )
  )[0]?.orgId;
  if (!owner) return false;
  await withOrg(owner, () =>
    db.transaction(async () => {
      const now = new Date();
      const found = (
        await db
          .select(columns(oauthToken))
          .from(oauthToken)
          .where(eq(oauthToken.hash, hash))
          .for('update')
      )[0];
      if (!found) return;
      const grant = (
        await db
          .select(columns(oauthGrant))
          .from(oauthGrant)
          .where(eq(oauthGrant.id, found.grantId))
          .for('update')
      )[0];
      if (grant && (clientId === undefined || grant.clientId === clientId)) {
        await revokeLocked(grant, now);
      }
    }),
  );
  return true;
}

/// A grant as an access token opens it: the grant itself, with the person's role as it stands now.
export interface ResolvedOAuth {
  grant: OAuthGrant;
  user: { id: string; name: string; role: Role };
  org: string;
}

export type AccessRead =
  { resolved: ResolvedOAuth } | { unresolved: 'unknown' | 'revoked' | 'expired' };

/** An OAuth bearer in the Authorization header, or null. A key (`fsk_`) belongs to the key reader;
 *  any other bearer is looked up as an access token, and only at `/v1/mcp`. */
export function readOAuthBearer(req: { header(name: string): string | undefined }): string | null {
  const bearer = req.header('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  return bearer && !bearer.startsWith(PREFIX) ? bearer : null;
}

/**
 * The grant an access token opens, or why it opens none. Runs across organisations because a Bearer
 * reaches the server before any session names one; the token's own organisation is the grant's, the
 * person's role is read at each call, and both the person and the organisation must still be live.
 * `lastUsedAt` is stamped at most once per `limits.oauth.grantTouch`, so the one read stays a read.
 */
export async function resolveOAuthAccess(token: string | null): Promise<AccessRead | null> {
  if (!token) return null;
  if (!token.startsWith(ACCESS_PREFIX)) return { unresolved: 'unknown' };
  const hash = digest(token);
  const row = (
    await acrossOrgs(() =>
      db
        .select({
          token: columns(oauthToken),
          grant: columns(oauthGrant),
          org: oauthGrant.orgId,
          userId: user.id,
          userName: user.name,
          userRole: user.role,
        })
        .from(oauthToken)
        .innerJoin(
          oauthGrant,
          and(eq(oauthGrant.id, oauthToken.grantId), eq(oauthGrant.orgId, oauthToken.orgId)),
        )
        .innerJoin(user, and(eq(user.id, oauthGrant.userId), eq(user.orgId, oauthGrant.orgId)))
        .innerJoin(organization, eq(organization.id, oauthGrant.orgId))
        .where(
          and(
            eq(oauthToken.hash, hash),
            eq(oauthToken.kind, 'access'),
            isNull(organization.deletedAt),
          ),
        ),
    )
  )[0];
  if (!row) return { unresolved: 'unknown' };
  if (row.grant.revokedAt) return { unresolved: 'revoked' };
  const now = Date.now();
  if (row.token.expiresAt.getTime() <= now) return { unresolved: 'expired' };
  const resolved: ResolvedOAuth = {
    grant: row.grant,
    user: { id: row.userId, name: row.userName, role: row.userRole },
    org: row.org,
  };
  const lastUsed = row.grant.lastUsedAt?.getTime();
  if (lastUsed !== undefined && now - lastUsed < limits.oauth.grantTouch) return { resolved };
  const at = new Date(now);
  await withOrg(row.org, () =>
    db.update(oauthGrant).set({ lastUsedAt: at }).where(eq(oauthGrant.id, row.grant.id)),
  );
  return { resolved: { ...resolved, grant: { ...row.grant, lastUsedAt: at } } };
}
