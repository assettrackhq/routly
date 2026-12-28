import { Stack, useLocalSearchParams } from 'expo-router';
import { WallEditor } from '@/media/walls/WallEditor';
import type { RouteParams } from '@/navigation/routes';

export default function NewWall() {
  const { from } = useLocalSearchParams<RouteParams['newWall']>();
  return (
    <>
      <Stack.Screen options={{ title: from ? 'Change live wall' : 'New live wall' }} />
      <WallEditor from={from} />
    </>
  );
}
