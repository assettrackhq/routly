// TachoSync import status, gated so a direct link without tacho.read explains the refusal.
import { RequireAction } from '@/flows/access';
import { TachoSyncStatus } from '@/tacho/TachoSyncStatus';

export default function TachoSyncScreen() {
  return (
    <RequireAction action="tacho.read">
      <TachoSyncStatus />
    </RequireAction>
  );
}
