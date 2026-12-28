// One tachograph file, gated so a direct link without tacho.read explains why.
import { useLocalSearchParams } from 'expo-router';
import { RequireAction } from '@/flows/access';
import { TachoFileDetail } from '@/tacho/TachoFileDetail';

export default function TachoFileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <RequireAction action="tacho.read">
      <TachoFileDetail id={id ?? ''} />
    </RequireAction>
  );
}
