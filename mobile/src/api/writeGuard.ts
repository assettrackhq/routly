// One in-flight write per editor, with late answers unable to change an unmounted screen.
import { useEffect, useRef } from 'react';
import { feel } from '@/lib/feel';

export function useWriteGuard(canWrite: boolean) {
  const running = useRef(false);
  const writable = useRef(canWrite);
  writable.current = canWrite;
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const write = async <T>(request: () => Promise<T | null>, accept: (answer: T) => void) => {
    if (!writable.current || running.current) return;
    running.current = true;
    try {
      const answer = await request();
      if (answer === null) return feel.refused();
      if (!mounted.current) return;
      feel.done();
      accept(answer);
    } finally {
      running.current = false;
    }
  };
  return { running, writable, write };
}
