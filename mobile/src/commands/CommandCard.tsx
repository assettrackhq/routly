// One command in the history: what was sent, what it carried, who asked and what came back.
import type { UnitCommand } from '@/api/schema';
import { commandStatus } from '@/domain/meta';
import { dateTime } from '@/lib/readerTime';
import { SPACE } from '@/theme';
import { Group, ListRow, Pill } from '@/ui';
import { askedByText, attemptsText, commandName, propertiesText, rttText } from './meta';

export function CommandCard({ command, zone }: { command: UnitCommand; zone?: string }) {
  const state = commandStatus(command.state);
  const properties = propertiesText(command.properties);
  const when = (iso: string | null) => (iso === null ? 'None' : dateTime(iso, zone));
  return (
    <Group style={{ marginBottom: SPACE.md }}>
      <ListRow
        title={commandName(command.name)}
        subtitle={command.name}
        trailing={<Pill label={state.label} tone={state.tone} icon={state.icon} />}
        chevron={false}
        untruncated
      />
      <ListRow title="Properties" subtitle={properties || 'None'} chevron={false} untruncated />
      <ListRow title="Asked by" value={askedByText(command.askedBy)} chevron={false} />
      <ListRow title="Tries" value={attemptsText(command.attempts)} chevron={false} />
      <ListRow
        title="Error"
        subtitle={command.error ?? 'None'}
        subtitleTone={command.error ? 'danger' : undefined}
        chevron={false}
        untruncated
      />
      <ListRow title="Reply" subtitle={command.reply ?? 'None'} chevron={false} untruncated />
      <ListRow
        title="Round trip"
        value={command.rttMs === null ? 'None' : rttText(command.rttMs)}
        chevron={false}
      />
      <ListRow title="Created" value={dateTime(command.createdAt, zone)} chevron={false} />
      <ListRow title="Sent" value={when(command.sentAt)} chevron={false} />
      <ListRow title="Answered" value={when(command.answeredAt)} chevron={false} />
      <ListRow
        title="Expires"
        value={command.expiresAt === null ? 'No expiry' : dateTime(command.expiresAt, zone)}
        chevron={false}
      />
    </Group>
  );
}
