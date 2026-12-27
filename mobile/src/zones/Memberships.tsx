import type { UnitGroup, ZoneGroup } from '@/api/schema';
import { Group, ListRow } from '@/ui';

export function MembershipPicker({
  title,
  groups,
  selected,
  onToggle,
  canWrite,
}: {
  title: string;
  groups: readonly (UnitGroup | ZoneGroup)[];
  selected: readonly string[];
  onToggle: (id: string) => void;
  canWrite: boolean;
}) {
  const known = new Set(groups.map((group) => group.id));
  const missing = selected.filter((id) => !known.has(id));
  return (
    <Group title={`${title}${groups.length === 0 && selected.length === 0 ? ' (none)' : ''}`}>
      {missing.map((id) => (
        <ListRow
          key={id}
          title="Group not in the available list"
          subtitle={id}
          value="Included"
          onPress={canWrite ? () => onToggle(id) : undefined}
          chevron={false}
        />
      ))}
      {groups.map((group) => (
        <ListRow
          key={group.id}
          title={group.name}
          value={selected.includes(group.id) ? 'Included' : undefined}
          selected={selected.includes(group.id)}
          onPress={canWrite ? () => onToggle(group.id) : undefined}
          chevron={false}
        />
      ))}
    </Group>
  );
}
