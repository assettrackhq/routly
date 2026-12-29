// A person's own ChatGPT plan: host identity, sealed one-time deposit and disconnect. The tokens
// are sealed under a context no other organisation, person or row opens; renewal lives next door.

import { randomBytes } from 'node:crypto';
import { CHATGPT_USAGE_URL, type ChatGptConnection, type ChatGptDeposit } from '@routly/contract';
import { and, eq, isNull } from 'drizzle-orm';
import { limits } from '../config/limits.js';
import { db } from '../db/client.js';
import { acrossOrgs, withOrg } from '../db/org.js';
import { chatGptConnection, chatGptHost, deviceLogin, organization, user } from '../db/schema.js';
import { writeAudit } from '../infra/audit.js';
import { ChatGptError, listModels, revokeRefresh } from '../infra/chatgpt.js';
import { accessTokenClaims, hasPlanScope, verifyIdToken } from '../infra/chatgptToken.js';
import { newId } from '../infra/id.js';
import { canSeal, seal } from '../infra/sealed.js';
import { hashApiKey } from './apikey.js';
import { contextOf, openPart, type Person, rowFor } from './chatgptRenew.js';

export { credentialFor } from './chatgptRenew.js';

/// This host's stable `ext_agent_host_id` for an organisation; the first connect on an install
/// names it, and the issued client is bound to it.
export async function ensureHostId(org: string): Promise<string> {
  const existing = await withOrg(org, () =>
    db.select({ id: chatGptHost.id }).from(chatGptHost).where(eq(chatGptHost.orgId, org)),
  );
  if (existing[0]) return existing[0].id;
  const id = `routly-${randomBytes(12).toString('base64url')}`;
  await withOrg(org, () =>
    db
      .insert(chatGptHost)
      .values({ orgId: org, id })
      .onConflictDoNothing({ target: chatGptHost.orgId }),
  );
  const again = await withOrg(org, () =>
    db.select({ id: chatGptHost.id }).from(chatGptHost).where(eq(chatGptHost.orgId, org)),
  );
  const stored = again[0];
  if (!stored) throw new Error('no ChatGPT host id was stored for this organisation');
  return stored.id;
}

export async function connectionStatus(who: Person): Promise<ChatGptConnection> {
  const row = await rowFor(who);
  return {
    connected: Boolean(row),
    account: row?.email ?? null,
    workspace: row?.workspace ?? null,
    model: row?.model ?? null,
    connectedAt: row ? row.createdAt.toISOString() : null,
    usageUrl: CHATGPT_USAGE_URL,
    canConnect: canSeal(),
  };
}

type DepositRefusal = { ok: false; status: 400 | 401 | 404 | 409 | 410 | 502; error: string };
/// Verifies and stores one deposit: the device approval binds it to the approver, the ID token to
/// OpenAI's verified subject and workspace, and the access-token scope proves the plan granted inference.
export async function depositConnection(
  input: ChatGptDeposit,
  options: { fetcher?: typeof fetch; now?: number; ip?: string } = {},
): Promise<{ ok: true; connection: ChatGptConnection } | DepositRefusal> {
  if (!canSeal())
    return {
      ok: false,
      status: 409,
      error:
        'This install cannot store a ChatGPT connection until an administrator sets FS_SECRET_KEY.',
    };
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now();
  const hash = hashApiKey(input.deposit);
  const approval = (
    await acrossOrgs(() =>
      db
        .select()
        .from(deviceLogin)
        .where(and(eq(deviceLogin.purpose, 'chatgpt'), eq(deviceLogin.depositHash, hash))),
    )
  )[0];
  if (!approval)
    return {
      ok: false,
      status: 401,
      error: 'The deposit secret is not valid; run `routly chatgpt connect` again.',
    };
  if (approval.depositUsedAt)
    return { ok: false, status: 410, error: 'This deposit was already used.' };
  if (approval.expiresAt.getTime() <= now)
    return {
      ok: false,
      status: 410,
      error: 'The approval ran out; run `routly chatgpt connect` again.',
    };
  const org = approval.orgId;
  const approverId = approval.approverId;
  if (!org || !approverId || approval.state !== 'used')
    return { ok: false, status: 401, error: 'The approval was not completed in the console.' };

  const approver = (
    await withOrg(org, () =>
      db
        .select({ id: user.id, name: user.name })
        .from(user)
        .innerJoin(organization, eq(organization.id, user.orgId))
        .where(and(eq(user.id, approverId), isNull(organization.deletedAt))),
    )
  )[0];
  if (!approver)
    return { ok: false, status: 401, error: 'The person who approved this sign-in is gone.' };

  const host = (
    await withOrg(org, () =>
      db.select({ id: chatGptHost.id }).from(chatGptHost).where(eq(chatGptHost.orgId, org)),
    )
  )[0];
  if (!host || host.id !== input.hostId)
    return { ok: false, status: 409, error: 'This deposit was made for another install host.' };

  let claims: { sub: string; email: string | null; workspace: string | null };
  try {
    claims = await verifyIdToken(
      { token: input.idToken, clientId: input.clientId, nonce: input.nonce },
      fetcher,
      now,
    );
  } catch (error) {
    if (error instanceof ChatGptError && error.code === 'jwks_unavailable')
      return { ok: false, status: 502, error: 'OpenAI keys could not be read; try again.' };
    return { ok: false, status: 400, error: 'The ChatGPT ID token did not verify.' };
  }
  if (!claims.workspace)
    return {
      ok: false,
      status: 409,
      error: 'The ChatGPT token names no workspace; connect a workspace account.',
    };

  let granted: { scope: string; sub: string };
  try {
    granted = await accessTokenClaims(input.accessToken, fetcher, now);
  } catch (error) {
    if (error instanceof ChatGptError && error.code === 'jwks_unavailable')
      return { ok: false, status: 502, error: 'OpenAI keys could not be read; try again.' };
    return { ok: false, status: 400, error: 'The ChatGPT access token did not verify.' };
  }
  /// Both tokens must name the same subject: an access token issued to somebody else never lands
  /// under this connection's row.
  if (granted.sub !== claims.sub)
    return {
      ok: false,
      status: 409,
      error: 'The ChatGPT access token belongs to another account.',
    };
  if (!hasPlanScope(input.scope) || !hasPlanScope(granted.scope))
    return {
      ok: false,
      status: 409,
      error: 'This ChatGPT plan did not grant the assistant permission.',
    };

  let models: { slug: string; displayName: string }[];
  try {
    models = await listModels(input.accessToken, fetcher);
  } catch (error) {
    const denied = error instanceof ChatGptError && /^models_http_40[13]$/.test(error.code);
    return denied
      ? { ok: false, status: 409, error: 'This ChatGPT plan is not eligible for the assistant.' }
      : { ok: false, status: 502, error: 'OpenAI could not be reached for its model list.' };
  }
  const model = models[0]?.slug;
  if (!model)
    return {
      ok: false,
      status: 409,
      error: 'The ChatGPT account lists no model for the assistant.',
    };

  const stored = await withOrg(org, () =>
    db.transaction(async (tx) => {
      const bound = await tx
        .select({
          userId: chatGptConnection.userId,
          subject: chatGptConnection.subject,
          workspace: chatGptConnection.workspace,
        })
        .from(chatGptConnection)
        .where(eq(chatGptConnection.clientId, input.clientId));
      if (
        bound.some(
          (row) =>
            row.userId !== approverId ||
            row.subject !== claims.sub ||
            row.workspace !== claims.workspace,
        )
      )
        return {
          ok: false as const,
          status: 409 as const,
          error: 'This OpenAI client is bound to another ChatGPT account.',
        };
      const claimed = await tx
        .update(deviceLogin)
        .set({ depositUsedAt: new Date(now) })
        .where(and(eq(deviceLogin.id, approval.id), isNull(deviceLogin.depositUsedAt)))
        .returning({ id: deviceLogin.id });
      if (!claimed[0])
        return {
          ok: false as const,
          status: 410 as const,
          error: 'This deposit was already used.',
        };
      await tx.delete(chatGptConnection).where(eq(chatGptConnection.userId, approverId));
      const id = newId();
      await tx.insert(chatGptConnection).values({
        orgId: org,
        id,
        userId: approverId,
        hostId: input.hostId,
        clientId: input.clientId,
        subject: claims.sub,
        email: claims.email,
        workspace: claims.workspace,
        scope: input.scope,
        model,
        refreshSealed: seal(input.refreshToken, contextOf(org, approverId, id, 'refresh')),
        accessSealed: seal(input.accessToken, contextOf(org, approverId, id, 'access')),
        accessExpiresAt: new Date(now + input.expiresIn * 1000),
      });
      return { ok: true as const };
    }),
  );
  if (!stored.ok) return stored;
  await withOrg(org, () =>
    writeAudit({
      actorId: approverId,
      actorName: approver.name,
      action: 'assistant.connect',
      target: approverId,
      detail: {
        via: 'device',
        hostId: input.hostId,
        clientId: input.clientId,
        workspace: claims.workspace,
        model,
      },
      ip: options.ip,
    }),
  );
  return { ok: true, connection: await connectionStatus({ id: approverId, orgId: org }) };
}

export async function disconnectConnection(
  who: Person,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: true; revoked: boolean } | DepositRefusal> {
  const row = await rowFor(who);
  if (!row) return { ok: false, status: 404, error: 'No ChatGPT connection is stored for you.' };
  let revoked = false;
  try {
    /// Bounded so Disconnect reaches local deletion promptly even when OpenAI's revocation
    /// endpoint stalls; a timeout is reported as an unconfirmed revocation.
    revoked = await revokeRefresh(
      { clientId: row.clientId, refreshToken: openPart(row, 'refresh') },
      fetcher,
      AbortSignal.timeout(limits.assistant.chatgpt.revokeTimeoutMs),
    );
  } catch {
    revoked = false;
  }
  await withOrg(who.orgId, () =>
    db
      .delete(chatGptConnection)
      .where(and(eq(chatGptConnection.id, row.id), eq(chatGptConnection.userId, who.id))),
  );
  return { ok: true, revoked };
}
