// Sealed tokens of one person's ChatGPT connection: opening them under the row's own context and
// renewing the pair with one serialised refresh, so two questions never present the same rotating
// refresh token. A refresh that proves the token set dead removes the connection.
import { and, eq } from 'drizzle-orm';
import { limits } from '../config/limits.js';
import { db } from '../db/client.js';
import { withOrg } from '../db/org.js';
import { chatGptConnection } from '../db/schema.js';
import { ChatGptError, refreshTokens } from '../infra/chatgpt.js';
import { seal, unseal } from '../infra/sealed.js';

export type ConnectionRow = typeof chatGptConnection.$inferSelect;
export type Person = { id: string; orgId: string };

export const contextOf = (org: string, userId: string, id: string, part: 'refresh' | 'access') =>
  `chatgpt:${org}:${userId}:${id}:${part}`;

export const openPart = (row: ConnectionRow, part: 'refresh' | 'access') =>
  unseal(
    part === 'refresh' ? row.refreshSealed : row.accessSealed,
    contextOf(row.orgId, row.userId, row.id, part),
  );

export const rowFor = async (who: Person): Promise<ConnectionRow | undefined> =>
  withOrg(who.orgId, () =>
    db
      .select()
      .from(chatGptConnection)
      .where(and(eq(chatGptConnection.userId, who.id), eq(chatGptConnection.orgId, who.orgId))),
  ).then((rows) => rows[0]);

export type Credential = { accessToken: string; model: string };
/// Refresh answers that prove the token set is dead; anything else preserves it and retries later.
const DEAD_REFRESH = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
  'http_400',
  'http_401',
  'token_failed',
]);

/// One in-flight refresh per person, so concurrent questions never both present the same rotating
/// refresh token to OpenAI and one of them is not refused as a replay.
const refreshing = new Map<string, Promise<Credential | null>>();
export async function credentialFor(who: Person, signal?: AbortSignal): Promise<Credential | null> {
  signal?.throwIfAborted();
  const key = `${who.orgId}:${who.id}`;
  let pending = refreshing.get(key);
  if (!pending) {
    /// The renewal carries its own deadline: a stalled network call ends with the question bound
    /// and the map entry released, so the next question starts fresh instead of joining a hang.
    const deadline = AbortSignal.timeout(limits.assistant.chatgpt.refreshTimeoutMs);
    pending = tokenFor(who, deadline).finally(() => refreshing.delete(key));
    refreshing.set(key, pending);
  }
  /// A question that runs out of time stops only its own wait; a renewal another question still
  /// needs goes on.
  if (!signal) return pending;
  pending.catch(() => undefined);
  return new Promise<Credential | null>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener('abort', stop);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', stop);
        reject(error);
      },
    );
  });
}

async function tokenFor(who: Person, signal: AbortSignal): Promise<Credential | null> {
  const row = await rowFor(who);
  if (!row) return null;
  const now = Date.now();
  const cached = { accessToken: openPart(row, 'access'), model: row.model };
  if (row.accessExpiresAt.getTime() > now + limits.assistant.chatgpt.refreshLeewayMs) {
    await withOrg(who.orgId, () =>
      db
        .update(chatGptConnection)
        .set({ lastUsedAt: new Date(now) })
        .where(eq(chatGptConnection.id, row.id)),
    );
    return cached;
  }
  const org = who.orgId;
  let set: { accessToken: string; refreshToken: string; expiresIn: number };
  try {
    set = await refreshTokens(
      {
        clientId: row.clientId,
        refreshToken: openPart(row, 'refresh'),
      },
      fetch,
      signal,
    );
  } catch (error) {
    if (error instanceof ChatGptError && DEAD_REFRESH.has(error.code)) {
      await withOrg(org, () =>
        db
          .delete(chatGptConnection)
          .where(
            and(
              eq(chatGptConnection.id, row.id),
              eq(chatGptConnection.refreshSealed, row.refreshSealed),
            ),
          ),
      );
      throw new ChatGptError('revoked', 'The ChatGPT connection was revoked.');
    }
    throw new ChatGptError('unreachable', 'OpenAI could not be reached to renew the connection.');
  }
  const expiresAt = new Date(Date.now() + set.expiresIn * 1000);
  const updated = await withOrg(org, () =>
    db
      .update(chatGptConnection)
      .set({
        refreshSealed: seal(set.refreshToken, contextOf(org, who.id, row.id, 'refresh')),
        accessSealed: seal(set.accessToken, contextOf(org, who.id, row.id, 'access')),
        accessExpiresAt: expiresAt,
        updatedAt: new Date(),
        lastUsedAt: new Date(),
      })
      .where(
        and(
          eq(chatGptConnection.id, row.id),
          eq(chatGptConnection.refreshSealed, row.refreshSealed),
        ),
      )
      .returning({ id: chatGptConnection.id }),
  );
  if (updated[0]) return { accessToken: set.accessToken, model: row.model };
  /// Another request rotated the token first: the row now holds the live pair, which is used as
  /// it stands so neither refresh token is presented twice.
  const fresh = await rowFor(who);
  return fresh ? { accessToken: openPart(fresh, 'access'), model: fresh.model } : null;
}
