// Recording owns its cookie outside React too: sign-out can retire an already-unmounted owner.
interface Holding {
  base: string;
  cookie: string;
  cancel: () => Promise<void>;
}

const holdings = new Set<Holding>();

export function holdRecording(
  base: string,
  cookie: string,
  cancel: () => Promise<void>,
): () => void {
  const held = { base, cookie, cancel };
  holdings.add(held);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holdings.delete(held);
  };
}

/** Revocation waits for only the captured session, never a replacement install's recording. */
export async function settleRecordings(base: string, cookie: string | null): Promise<void> {
  const header = cookie === null ? null : `fs_session=${cookie}`;
  const waiting = [...holdings].filter((held) => held.base === base && held.cookie === header);
  await Promise.allSettled(waiting.map((held) => held.cancel()));
}
