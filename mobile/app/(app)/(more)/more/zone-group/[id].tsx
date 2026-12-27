import { useLocalSearchParams } from 'expo-router';
import { ZoneGroup } from '@/zones/ZoneGroup';

export default function ZoneGroupScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  return <ZoneGroup id={params.id} />;
}
