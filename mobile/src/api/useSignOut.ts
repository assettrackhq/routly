import * as Store from 'expo-secure-store';
import { type RefObject, useCallback } from 'react';
import type { createAccountDeletion } from './account-deletion';
import { closing } from './closing';
import { COOKIE, closeSession } from './sign-out';

export const useSignOut = (
  signingOut: RefObject<boolean>,
  base: string,
  cookie: string | null,
  owner: string | undefined,
  deletion: ReturnType<typeof createAccountDeletion>,
  invalidate: () => void,
  retryDeletion: () => Promise<void>,
) => {
  const signOut = useCallback(
    () =>
      closing(signingOut, async () => {
        // Never abandon accepted deletion; a later sign-out retries incomplete local cleanup.
        if (deletion.inFlight()) await deletion.settle();
        if (deletion.claimed()) return retryDeletion();
        invalidate();
        await closeSession(
          base,
          cookie,
          () => Store.deleteItemAsync(COOKIE).catch(() => {}),
          owner,
        );
      }),
    [base, cookie, deletion, invalidate, owner, retryDeletion, signingOut],
  );
  return signOut;
};
