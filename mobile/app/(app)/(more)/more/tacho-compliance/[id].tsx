// A driver's indicative compliance, gated so a direct link without tacho.read explains the refusal.
import { useLocalSearchParams } from 'expo-router';
import { RequireAction } from '@/flows/access';
import { TachoCompliance } from '@/tacho/TachoCompliance';

export default function TachoComplianceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <RequireAction action="tacho.read">
      <TachoCompliance id={id} />
    </RequireAction>
  );
}
