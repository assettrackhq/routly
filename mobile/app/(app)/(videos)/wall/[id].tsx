import { Stack, useLocalSearchParams } from 'expo-router';
import { LiveWall } from '@/media/walls/LiveWall';
import type { RouteParams } from '@/navigation/routes';

export default function Wall() {
  const { id } = useLocalSearchParams<RouteParams['wall']>();
  return (
    <>
      <Stack.Screen options={{ title: 'Live wall' }} />
      <LiveWall id={id} />
    </>
  );
}
