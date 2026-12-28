// Unit tracking, gated so a direct link without tacho.upload explains the refusal.
import { RequireAction } from '@/flows/access';
import { TachoTracking } from '@/tacho/TachoTracking';

export default function TachoTrackingScreen() {
  return (
    <RequireAction action="tacho.upload">
      <TachoTracking />
    </RequireAction>
  );
}
