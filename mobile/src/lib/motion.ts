// The phone's Reduce Motion setting, read for the one thing here that moves on its own: a camera
// following the replay cursor. A reduced setting makes the map jump from point to point instead.
import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const info = AccessibilityInfo as typeof AccessibilityInfo | undefined;
    let alive = true;
    const read = info?.isReduceMotionEnabled?.();
    if (read && typeof read.then === 'function') {
      void read
        .then((on) => {
          if (alive) setReduced(Boolean(on));
        })
        .catch(() => {});
    }
    const listener = info?.addEventListener?.('reduceMotionChanged', (on) =>
      setReduced(Boolean(on)),
    );
    return () => {
      alive = false;
      listener?.remove?.();
    };
  }, []);

  return reduced;
}
