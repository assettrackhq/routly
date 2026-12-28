// The unit screen's way into command history, for every signed-in role and every unit.
import { go } from '@/flows/go';
import { to } from '@/navigation/routes';
import { Group, ListRow } from '@/ui';

export function UnitCommandsEntry({ id }: { id: string }) {
  return (
    <Group
      title="Commands"
      note="What was sent to this unit and what it answered. This is history, not the device's current condition."
    >
      <ListRow title="Command history" icon="clock" onPress={go(to('commands', { id }))} />
    </Group>
  );
}
