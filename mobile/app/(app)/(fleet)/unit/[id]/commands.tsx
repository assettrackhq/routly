import { useLocalSearchParams } from 'expo-router';
import { CommandHistory } from '@/commands/CommandHistory';

export default function UnitCommandsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <CommandHistory id={id} />;
}
