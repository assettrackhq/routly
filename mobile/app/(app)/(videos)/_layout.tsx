import { Stack } from 'expo-router';
import { ColdLinkBack } from '@/navigation/ColdLinkBack';
import { to } from '@/navigation/routes';
import { useTheme } from '@/theme';
import { stackLook } from '@/ui/stack';

const back = () => <ColdLinkBack fallback={to('videos')} />;

export default function VideosStack() {
  const { c } = useTheme();
  return (
    <Stack screenOptions={stackLook(c)}>
      <Stack.Screen name="videos" options={{ title: 'Videos', headerLargeTitle: true }} />
      <Stack.Screen name="walls" options={{ title: 'Live walls', headerLeft: back }} />
      <Stack.Screen name="wall/[id]" options={{ title: 'Live wall', headerLeft: back }} />
      <Stack.Screen name="wall/new" options={{ title: 'New live wall', headerLeft: back }} />
      <Stack.Screen name="search/media" options={{ title: 'Search media', headerLeft: back }} />
      <Stack.Screen name="pull" options={{ title: 'Request a pull', headerLeft: back }} />
      <Stack.Screen name="media/[id]" options={{ title: 'Video', headerLeft: back }} />
    </Stack>
  );
}
