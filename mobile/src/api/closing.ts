import type { RefObject } from 'react';

/** Controls one transition, without retaining its captured session after settlement. */
export const closing = async (
  lock: RefObject<boolean>,
  close: () => Promise<void>,
): Promise<void> => {
  if (lock.current) return;
  lock.current = true;
  try {
    await close();
  } finally {
    lock.current = false;
  }
};
