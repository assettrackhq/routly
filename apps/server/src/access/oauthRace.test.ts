// A consent transaction that has read its pending request can still be waiting when the
// organization is deleted and its batch revocation commits. PGlite holds one connection for a
// transaction, so the consent transaction is mocked to run without BEGIN and is paused after its
// pending-row read until the deletion completes: exactly the state a waiting grant insert sees.
import { AsyncLocalStorage } from 'node:async_hooks';
import { expect, it, vi } from 'vitest';

const { deps } = await import('../ports/index.js');
const { db } = await import('../db/client.js');
const { acrossOrgs, withOrg } = await import('../db/org.js');
const { oauthCode, oauthGrant, oauthPending, organization, user } = await import('../db/schema.js');
const { limits } = await import('../config/limits.js');
const { defaultInstallName, softDeleteOrganization } = await import('../domain/settings/index.js');
const { hashApiKey } = await import('./apikey.js');
const { answerConsent } = await import('./oauthConsent.js');
const { pkceChallenge } = await import('./oauthToken.js');

const RACE_ORG = 'org-oauth-consent-race';
const PERSON = 'u-oauth-consent-race';
const RESOURCE = 'https://fleet.example.com/v1/mcp';
const REDIRECT = 'https://chat.example.com/cb';
const VERIFIER = 'a-verifier-long-enough-for-pkce-0123456789abcdefghij';

it('refuses a consent grant when the organization is deleted while consent waits', async () => {
  await acrossOrgs(() => db.insert(organization).values({ id: RACE_ORG, name: RACE_ORG }));
  await withOrg(RACE_ORG, () =>
    db.insert(user).values({
      id: PERSON,
      email: `${PERSON}@example.com`,
      name: 'Racer',
      role: 'owner',
      passwordHash: 'x',
    }),
  );
  const pending = 'pending-consent-race';
  await withOrg(RACE_ORG, () =>
    db.insert(oauthPending).values({
      hash: hashApiKey(pending),
      userId: PERSON,
      clientId: 'https://chat.example.com/client.json',
      clientName: 'Chat',
      redirectUri: REDIRECT,
      codeChallenge: pkceChallenge(VERIFIER),
      resource: RESOURCE,
      access: 'read',
      expiresAt: new Date(Date.now() + limits.oauth.consentLife),
    }),
  );

  const base = deps().database.db;
  const bypass = new AsyncLocalStorage<boolean>();
  const realTransaction = base.transaction.bind(base);
  const transaction = vi
    .spyOn(base, 'transaction')
    .mockImplementation(((work: (tx: unknown) => Promise<unknown>, config?: unknown) =>
      bypass.getStore() ? work(base) : realTransaction(work as never, config as never)) as never);

  let started = () => {};
  let resume = () => {};
  const reading = new Promise<void>((done) => {
    started = done;
  });
  const release = new Promise<void>((done) => {
    resume = done;
  });
  const baseSelect = base.select.bind(base);
  let pausing = false;
  const pauseAfterRead = (target: object): object =>
    new Proxy(target, {
      get(from, key) {
        const value = Reflect.get(from, key, from);
        if (key === 'then' && !pausing) {
          pausing = true;
          return (ok: (rows: unknown) => unknown, bad: (error: unknown) => unknown) =>
            (value as (a: unknown, b: unknown) => unknown).call(
              from,
              (rows: unknown) => {
                started();
                return release.then(() => ok(rows));
              },
              bad,
            );
        }
        return typeof value === 'function'
          ? (...args: unknown[]) => {
              const next = value.apply(from, args);
              return typeof next === 'object' && next !== null ? pauseAfterRead(next) : next;
            }
          : value;
      },
    });
  const select = vi.spyOn(base, 'select').mockImplementation(((
    fields?: Record<string, unknown>,
  ) => {
    const rows = baseSelect(fields as never);
    const pendingRead = !!fields?.codeChallenge && !!fields?.redirectUri;
    return pendingRead ? pauseAfterRead(rows) : rows;
  }) as never);

  try {
    const consenting = bypass.run(true, () =>
      withOrg(RACE_ORG, () =>
        answerConsent(
          { pending, decision: 'allow', access: 'read' },
          { id: PERSON, name: 'Racer', ip: '' },
          'https://fleet.example.com',
        ),
      ),
    );
    await reading;
    const deleted = await bypass.run(false, () =>
      withOrg(RACE_ORG, () => softDeleteOrganization(defaultInstallName)),
    );
    expect(deleted).toEqual({ ok: true });
    resume();
    const outcome = await consenting;
    expect(outcome).toMatchObject({
      state: 'unavailable',
      error: 'organization is already deleted',
    });
    expect(await withOrg(RACE_ORG, () => db.select().from(oauthGrant))).toEqual([]);
    expect(await withOrg(RACE_ORG, () => db.select().from(oauthCode))).toEqual([]);
  } finally {
    resume();
    select.mockRestore();
    transaction.mockRestore();
  }
});
