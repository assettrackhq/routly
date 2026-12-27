// Grants a person makes to a chat app over OAuth: created at consent, listed in Account, and ended
// by disconnecting or by reuse. Codes and tokens live in oauthToken.ts.
import type { OAuthAccess } from '@routly/contract';
import { and, eq, isNull } from 'drizzle-orm';
import { limits } from '../config/limits.js';
import { columns, db } from '../db/client.js';
import { type OAuthGrant, oauthGrant, user } from '../db/schema.js';
import { lockLiveOrganization } from '../domain/settings/index.js';
import { newId } from '../infra/id.js';

/** What the person agreed to at consent: the app's metadata, the resource and the access. */
export interface GrantTerms {
  client: { id: string; name: string };
  resource: string;
  access: OAuthAccess;
}

/**
 * Creates a live grant for the person, as long as they hold fewer than `limits.oauth.grantsMost`
 * and the organisation is live. KEY SHARE on the organisation row holds off a deletion taking its
 * UPDATE lock until this transaction ends, so a deletion that revokes every grant cannot commit
 * before a consent insert that would escape its batch; a consent waiting on that lock sees the
 * deleted marker and is refused. The person's row is locked for the count and the insert, so two
 * consents at once cannot both take the last spare slot. Runs in the caller's organisation, like
 * every signed-in write.
 */
export async function createGrant(
  owner: { id: string },
  terms: GrantTerms,
): Promise<{ grant: OAuthGrant } | { error: string }> {
  return db.transaction(async (tx) => {
    if (!(await lockLiveOrganization(tx, 'key share')))
      return { error: 'organization is already deleted' };
    const person = (
      await db.select({ id: user.id }).from(user).where(eq(user.id, owner.id)).for('update')
    )[0];
    if (!person) return { error: 'no such person' };
    const live = await db
      .select({ id: oauthGrant.id })
      .from(oauthGrant)
      .where(and(eq(oauthGrant.userId, owner.id), isNull(oauthGrant.revokedAt)));
    if (live.length >= limits.oauth.grantsMost) {
      return { error: `at most ${limits.oauth.grantsMost} connected apps: disconnect one first` };
    }
    const grant = (
      await db
        .insert(oauthGrant)
        .values({
          id: newId(),
          userId: owner.id,
          clientId: terms.client.id,
          clientName: terms.client.name,
          resource: terms.resource,
          access: terms.access,
        })
        .returning(columns(oauthGrant))
    )[0]!;
    return { grant };
  });
}

/** Ends every live grant a person holds and returns them. On the ambient `db`, so a caller's
 *  transaction takes it in: the person's removal deletes their row, which cascades to the grants. */
export const revokeGrantsOf = async (userId: string): Promise<OAuthGrant[]> =>
  await db
    .update(oauthGrant)
    .set({ revokedAt: new Date() })
    .where(and(eq(oauthGrant.userId, userId), isNull(oauthGrant.revokedAt)))
    .returning(columns(oauthGrant));

/**
 * Ends a grant so every code and token behind it stops at once. Null when there is no such grant in
 * the caller's organisation, or when `owner` is given and the grant is not theirs; `revoked` is
 * false when it was already dead and nothing changed.
 */
export async function revokeGrant(
  id: string,
  owner?: string,
): Promise<{ grant: OAuthGrant; revoked: boolean } | null> {
  const row = (
    await db.select(columns(oauthGrant)).from(oauthGrant).where(eq(oauthGrant.id, id))
  )[0];
  if (!row || (owner !== undefined && row.userId !== owner)) return null;
  if (row.revokedAt) return { grant: row, revoked: false };
  const dead = (
    await db
      .update(oauthGrant)
      .set({ revokedAt: new Date() })
      .where(and(eq(oauthGrant.id, id), isNull(oauthGrant.revokedAt)))
      .returning(columns(oauthGrant))
  )[0];
  if (dead) return { grant: dead, revoked: true };
  /// Another call revoked it between the read and the update: report the row it wrote.
  const now = (
    await db.select(columns(oauthGrant)).from(oauthGrant).where(eq(oauthGrant.id, id))
  )[0];
  return now ? { grant: now, revoked: false } : null;
}
