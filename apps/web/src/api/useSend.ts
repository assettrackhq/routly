// One in-flight write and its failure; its receipt goes to the bubble. `send` reports a refusal
// in the page's error line; `ask` rethrows it for a dialog and leaves the page's error alone.
import { useCallback, useEffect, useRef, useState } from 'react';
import { say } from './receipt';

export function useSend() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set on the way in as well as the way out: in development React mounts, unmounts and
  // mounts again, and a flag only ever cleared would leave every later send unable to
  // report it had finished — the button would stay disabled after the first click.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const ask = useCallback(
    async <T>(run: () => Promise<T>, note?: string, undo?: () => void): Promise<T> => {
      setBusy(true);
      setError(null);
      try {
        const answer = await run();
        if (note) say(note, undo ? { undo } : {});
        return answer;
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [],
  );
  const send = useCallback(
    async <T>(run: () => Promise<T>, note?: string, undo?: () => void): Promise<T | undefined> => {
      try {
        return await ask(run, note, undo);
      } catch (failed) {
        if (alive.current) setError((failed as Error).message);
        return undefined;
      }
    },
    [ask],
  );
  const clear = useCallback(() => setError(null), []);
  return { send, ask, busy, error, clear };
}
