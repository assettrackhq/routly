// Pending destruction is storage, outside the React lifecycle: it survives its component.
import * as Store from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { clearHandoffFiles } from '../media/handoff';
import { stopLiveFor } from '../media/liveStop';
import { settleRecordings } from '../media/recordHold';
import { ApiError, call, cancelRequests } from './client';
import { addressOf, INSTALL } from './install';

const PENDING = 'routly.signout';
const RECOVERY = 'routly.recovery';
const DELETION = 'routly.deletion';
export const COOKIE = 'routly.cookie';
export const NAME = 'fs_session';
export interface Pending {
  base: string;
  cookie: string;
  owner?: string;
  deleted?: boolean;
}

export const cookieHeader = (cookie: string | null): string | null =>
  cookie ? `${NAME}=${cookie}` : null;

// One queue for the process, as there is one store: a late write cannot overtake another sign-in,
// sign-out or deletion. A queued write must not queue another and wait for it.
let writing: Promise<unknown> = Promise.resolve();
export const commitStore = <T>(write: () => Promise<T>): Promise<T> => {
  const committed = writing.then(write);
  writing = committed.catch(() => {});
  return committed;
};

const validPending = (one: Pending): boolean => {
  if (typeof one?.base !== 'string' || typeof one.cookie !== 'string') return false;
  if (!one.base || !one.cookie.trim()) return false;
  try {
    return addressOf(one.base) === one.base;
  } catch {
    return false;
  }
};

const read = async (key: string): Promise<Pending[]> => {
  const raw = await Store.getItemAsync(key);
  // SecureStore distinguishes an absent value (null) from a present empty string.
  if (raw === null) return [];
  try {
    const records = [JSON.parse(raw) as Pending | Pending[]].flat();
    if (key === PENDING && records.length === 0) throw new Error('Malformed sign-out record');
    if (key === PENDING && !records.every(validPending)) {
      throw new Error('Malformed sign-out record');
    }
    return records.filter((one) => typeof one?.base === 'string' && typeof one.cookie === 'string');
  } catch {
    if (key === PENDING) {
      throw new Error(
        'The saved sign-out record is invalid. Abandon the pending sign-out to continue.',
      );
    }
    return [];
  }
};
const readPending = () => read(PENDING);
const CLOSED = 'revoked-pending:';
const preserve = (key: string, value: string) =>
  Store.setItemAsync(key, value, { keychainAccessible: Store.WHEN_UNLOCKED });

// A pending record in the credential slot is not a cookie; it can never restore an identity.
const closedCookie = (stored: string | null): Pending | null => {
  if (!stored?.startsWith(CLOSED)) return null;
  try {
    const record = JSON.parse(stored.slice(CLOSED.length)) as Pending;
    if (!validPending(record)) throw new Error('Invalid pending credential');
    return record;
  } catch {
    throw new Error('The saved sign-out credential is invalid. Abandon it to continue.');
  }
};

const recoverClosed = async (known?: Pending[]): Promise<Pending[]> => {
  const [stored, recovery] = await Promise.all([
    Store.getItemAsync(COOKIE),
    Store.getItemAsync(RECOVERY),
  ]);
  const escaped = closedCookie(recovery);
  const closed = [closedCookie(stored), escaped].filter((one) => one !== null);
  if (closed.length === 0) return known ?? [];
  const owed = known ?? (await readPending());
  const records = [...closed, ...owed].filter(
    (one, index, all) => all.findIndex((other) => matches(one, other)) === index,
  );
  await writePending(records);
  // Never delete a raw cookie here: a later install may already own it. savedCookie matches it.
  if (closedCookie(stored)) await Store.deleteItemAsync(COOKIE).catch(() => {});
  if (escaped) await Store.deleteItemAsync(RECOVERY).catch(() => {});
  return records;
};

export const readDeletion = async (): Promise<Pending | null> => (await read(DELETION))[0] ?? null;

const matches = (one: Pending, other: Pending): boolean =>
  one.base === other.base && one.cookie === other.cookie;

// Whether an attempt has failed for a revocation still on record; the sign-in screen watches it.
let stalled = false;
const watchers = new Set<() => void>();
const publish = (next: boolean): void => {
  stalled = next;
  for (const watcher of watchers) watcher();
};
export const useStalledSignOut = (): boolean =>
  useSyncExternalStore(
    (watcher) => {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    () => stalled,
    () => stalled,
  );

const writePending = async (owed: Pending[]): Promise<void> => {
  if (owed.length === 0) {
    await Store.deleteItemAsync(PENDING);
    publish(false);
    return;
  }
  await preserve(PENDING, JSON.stringify(owed.length === 1 ? owed[0] : owed));
};

const dropPending = async (retired: (one: Pending) => boolean): Promise<void> => {
  const owed = await readPending();
  const kept = owed.filter((one) => !retired(one));
  if (kept.length !== owed.length) await writePending(kept);
};

export const markDeletion = async (record: Pending): Promise<void> => {
  // An unrelated accepted marker can never authorize clearing this session's stored credential.
  const existing = await readDeletion();
  if (existing && !matches(existing, record)) {
    throw new ApiError(0, 'Another account needs local cleanup before a new sign-in.');
  }
  await preserve(DELETION, JSON.stringify({ ...record, deleted: true }));
};

/** Every accepted account deletion has a durable record before this can remove auth. */
export async function finishDeletion(record: Pending): Promise<void> {
  const durable = await readDeletion();
  if (!durable?.deleted || !matches(durable, record)) {
    throw new ApiError(
      0,
      'Local account deletion is not recorded. Retry cleanup before signing in.',
    );
  }
  // Propagate every rejection: no shared catch can present cleanup as successful.
  await Promise.all([
    Store.deleteItemAsync(COOKIE),
    dropPending((one) => matches(one, record)),
    Promise.resolve().then(clearHandoffFiles),
  ]);
  await Store.deleteItemAsync(DELETION);
}

export const recoverDeletion = async (): Promise<Pending | null> => {
  const deleted = await readDeletion();
  if (deleted) await finishDeletion(deleted);
  return deleted;
};

const revoke = async (at: string, cookie: string): Promise<boolean> => {
  try {
    await call(at, 'post', '/v1/auth/sign-out', {
      cookie: cookieHeader(cookie),
      independent: true,
    });
    return true;
  } catch (reason) {
    return reason instanceof ApiError && reason.status === 401;
  }
};

// The stored cookie goes before the record that disowns it: a removal that fails keeps the record,
// and with it savedCookie()'s refusal to restore that session.
const retire = (retired: (one: Pending) => boolean, abandon = false): Promise<void> =>
  commitStore(async () => {
    let owed: Pending[];
    try {
      owed = await readPending();
    } catch (reason) {
      if (!abandon) throw reason;
      // Explicit discard is the reconciliation for a record that cannot identify a session.
      await Store.deleteItemAsync(COOKIE);
      // The guard must survive a failure to remove the credential it protects.
      await Store.deleteItemAsync(PENDING);
      await Store.deleteItemAsync(RECOVERY);
      publish(false);
      return;
    }
    const base = await Store.getItemAsync(INSTALL);
    const cookie = await Store.getItemAsync(COOKIE);
    const escaped = abandon ? null : closedCookie(await Store.getItemAsync(RECOVERY));
    const captured = abandon ? null : closedCookie(cookie);
    const discarded = abandon || (escaped && retired(escaped));
    if (!abandon && cookie && owed.length > 0 && !base) {
      throw new Error('The stored install is missing. Abandon the pending sign-out to continue.');
    }
    if (
      cookie &&
      (abandon ||
        (base && [...owed].some((one) => retired(one) && matches(one, { base, cookie }))) ||
        (escaped && retired(escaped) && matches(escaped, { base: base ?? '', cookie })) ||
        (captured && retired(captured)))
    ) {
      await Store.deleteItemAsync(COOKIE);
    }
    if (discarded && !(await Store.getItemAsync(COOKIE))) await Store.deleteItemAsync(RECOVERY);
    await dropPending(retired);
    if (abandon) publish(false);
  });

/** Gives up on every recorded revocation. The sessions stay signed out on this phone. */
export const abandonSignOut = (): Promise<void> => retire(() => true, true);

// Only the storage steps are queued: an install that never answers holds up no sign-in.
const settle = async (
  record: Pending,
  revocation: Promise<boolean>,
  interrupted = false,
): Promise<void> => {
  try {
    if (await revocation) await retire((one) => matches(one, record));
    else
      await commitStore(async () =>
        publish(
          interrupted ||
            (await readPending()).length > 0 ||
            closedCookie(await Store.getItemAsync(COOKIE)) !== null ||
            closedCookie(await Store.getItemAsync(RECOVERY)) !== null,
        ),
      );
  } catch {
    // An unresolved identity must not hide the explicit recovery action after a restart.
    publish(true);
  }
};

export const retryRevocations = async (): Promise<void> => {
  const owed = await commitStore(async () => {
    try {
      // The unreadable pending record must reach savedCookie's fail-closed guard first.
      const owed = await readPending();
      return recoverClosed(owed).catch(() => {
        publish(true);
        return owed;
      });
    } catch {
      publish(true);
      return [];
    }
  });
  // An optional identity read cannot reject startup or stop the independent retries.
  const installed = owed.length
    ? await commitStore(() => Store.getItemAsync(INSTALL)).catch(() => null)
    : null;
  // Without a readable install identity, recovery is actionable even when revocation never settles.
  if (owed.length > 0 && !installed) publish(true);
  await Promise.all(owed.map((one) => settle(one, revoke(one.base, one.cookie))));
};

/** The cookie to restore; one a sign-out has on record is removed instead. Run it in commitStore. */
export const savedCookie = async (): Promise<string | null> => {
  // Preserve the pending-record-first fault boundary: a cookie read must not block its recovery.
  const owed = await readPending();
  const pending = await recoverClosed(owed);
  const cookie = await Store.getItemAsync(COOKIE);
  // The captured credential is for explicit revocation only, never for automatic session adoption.
  if (closedCookie(cookie)) return null;
  if (!cookie || pending.length === 0) {
    return cookie;
  }
  // This identity is only for matching an old revocation, never for adopting a credential.
  // A missing install is not fatal unless a cookie has a matching pending sign-out to exclude.
  const base = await Store.getItemAsync(INSTALL);
  if (!base) {
    publish(true);
    throw new Error('The stored install is missing. Abandon the pending sign-out to continue.');
  }
  if (!base || !pending.some((one) => matches(one, { base, cookie }))) return cookie;
  await Store.deleteItemAsync(COOKIE).catch(() => {});
  return null;
};

/** One boot's restore precedes its independent revocation retry, including a failed credential read. */
export const restoreCookie = async (): Promise<string | null> => {
  try {
    return await savedCookie();
  } finally {
    void retryRevocations();
  }
};

/** Resolves once this phone is signed out; the install's answer is settled behind it. */
export const closeSession = async (
  at: string,
  cookie: string | null,
  forget: () => Promise<void>,
  owner?: string,
): Promise<void> => {
  const record = cookie ? { base: at, cookie, owner } : null;
  const closed = commitStore(async () => {
    let markerInCookie = false;
    // A repeated sign-out must not discard a revocation marker it has not promoted.
    if (!record) await recoverClosed();
    if (record) {
      await readPending()
        .then(async (owed) => {
          await writePending([...owed.filter((one) => !matches(one, record)), record]);
        })
        .catch(async () => {
          // Preserve the credential, without restoring it, in an independent protected slot.
          const marker = `${CLOSED}${JSON.stringify(record)}`;
          await preserve(COOKIE, marker).then(
            () => {
              markerInCookie = true;
            },
            () => preserve(RECOVERY, marker),
          );
        });
    }
    // Forgetting the raw cookie must not delete the only protected closure record.
    if (markerInCookie) return;
    try {
      await forget();
    } catch (reason) {
      // A durable primary record or the marker above already disowns this captured session.
      if (!record) throw reason;
    }
  });
  // Preserve the original credential if no protected closure record is writable: local sign-out
  // has not completed durably. Captured-cookie cleanup cannot bypass this error boundary.
  const failure = await closed.catch((reason: unknown) => reason);
  cancelRequests();
  // Revocation follows this cookie's final recording traffic as well as the captured live stop.
  await Promise.all([stopLiveFor(at, cookie), settleRecordings(at, cookie)]);
  if (record) void settle(record, revoke(record.base, record.cookie), failure !== null);
  if (failure) {
    publish(true);
    throw failure;
  }
};
