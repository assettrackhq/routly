import { type ReactNode, useEffect, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { Busy, Button, Missing, Page } from '@/ui';

/** A direct link explains denied access; revocation after opening only withdraws live writes. */
export function ZoneWriteGate({ children }: { children: (canWrite: boolean) => ReactNode }) {
  const access = useAccess();
  const decision = accessDecision(access, 'zones.write');
  const [opened, setOpened] = useState(decision.state === 'ready');
  useEffect(() => {
    if (decision.state === 'ready') setOpened(true);
  }, [decision.state]);
  if (!opened) {
    if (decision.state === 'loading') return <Busy label="Reading your access…" />;
    return (
      <Page>
        <Missing>{decision.message}</Missing>
        {decision.state === 'unavailable' ? (
          <Button label="Try again" kind="plain" onPress={access.reload} />
        ) : null}
      </Page>
    );
  }
  return children(decision.state === 'ready');
}
