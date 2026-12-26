import { useLocalSearchParams } from 'expo-router';
import { Zone } from '@/zones/Zone';

export default function ZoneRoute() {
  const { id, created } = useLocalSearchParams<{ id: string; created?: string }>();
  return <Zone id={id} createdAt={created} />;
}
