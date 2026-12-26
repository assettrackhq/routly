// A form that still holds edits asks before the screen, the back gesture or the Android back button
// throws them away. A confirmed discard lets the pending navigation through once.
import { usePreventRemove } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ask } from '@/ui';

const discard = (then: () => void) =>
  ask(
    'Discard unsaved changes?',
    [{ label: 'Discard', destructive: true }],
    (at) => {
      if (at === 0) then();
    },
    'Your changes have not been saved.',
  );

export function useUnsavedChanges(dirty: boolean) {
  const [cleared, setCleared] = useState(false);
  const leave = useCallback(
    (then: () => void, options: { discard?: boolean } = {}) => {
      // A completed destructive write may discard its own editor, not pretend there are new edits.
      if (options.discard) {
        setCleared(true);
        then();
        return;
      }
      if (!dirty) return then();
      discard(() => {
        setCleared(true);
        then();
      });
    },
    [dirty],
  );
  useEffect(() => {
    if (!dirty) setCleared(false);
  }, [dirty]);
  usePreventRemove(dirty && !cleared, ({ repeat }) => leave(repeat));
  return leave;
}
