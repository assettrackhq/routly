// The live OAuth connections Account lists and disconnects. Every query runs in the caller's
// organisation; row level security makes a grant anywhere else indistinguishable from no grant.
import type { OAuthGrantInfo } from '@routly/contract';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { revokeGrant } from '../../access/oauthGrant.js';
import { db } from '../../db/client.js';
import { oauthGrant, user } from '../../db/schema.js';

/** A person's own grants when `owner` is given, or the whole organisation's for a key manager. */
export async function listOAuthGrants(owner?: string): Promise<OAuthGrantInfo[]> {
  const rows = await db
    .select({
      id: oauthGrant.id,
      clientId: oauthGrant.clientId,
      clientName: oauthGrant.clientName,
      personId: user.id,
      personName: user.name,
      access: oauthGrant.access,
      createdAt: oauthGrant.createdAt,
      lastUsedAt: oauthGrant.lastUsedAt,
    })
    .from(oauthGrant)
    .innerJoin(user, and(eq(user.id, oauthGrant.userId), eq(user.orgId, oauthGrant.orgId)))
    .where(and(isNull(oauthGrant.revokedAt), owner ? eq(oauthGrant.userId, owner) : undefined))
    .orderBy(desc(oauthGrant.createdAt), desc(oauthGrant.id));
  return rows.map((row) => ({
    id: row.id,
    clientName: row.clientName,
    clientDomain: new URL(row.clientId).host,
    person: { id: row.personId, name: row.personName },
    access: row.access,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  }));
}

/** The revoked grant plus its person's name, which the route's audit row needs. */
export async function disconnectOAuthGrant(id: string, owner?: string) {
  const found = await revokeGrant(id, owner);
  if (!found) return null;
  const person = (
    await db.select({ name: user.name }).from(user).where(eq(user.id, found.grant.userId))
  )[0];
  return { ...found, personName: person?.name ?? '' };
}
