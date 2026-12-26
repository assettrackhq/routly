import { useLocalSearchParams } from 'expo-router';
import { UnitGroup } from '@/units/UnitGroup';

export default function UnitGroupRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <UnitGroup key={id} id={id} />;
}
