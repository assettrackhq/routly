// Alarm choices that are lists rather than switches: each row is one option, and the tick says
// whether it narrows what reaches this person. An empty selection is its own row so clearing a
// filter never needs the person to guess which row to untick.
import { Group, ListRow, Txt } from '@/ui';

export interface Pick {
  id: string;
  label: string;
}

export function OneChoices({
  title,
  note,
  empty,
  choices,
  chosen,
  onChoose,
}: {
  title: string;
  note?: string;
  empty?: string;
  choices: Pick[];
  chosen: string | null;
  onChoose: (id: string) => void;
}) {
  return (
    <Group title={title} note={note}>
      {choices.map((choice) => (
        <ListRow
          key={choice.id}
          title={choice.label}
          icon={chosen === choice.id ? 'checkmark.circle.fill' : 'circle'}
          selected={chosen === choice.id}
          onPress={() => onChoose(choice.id)}
          chevron={false}
        />
      ))}
      {choices.length === 0 && empty ? (
        <Txt face="footnote" tone="muted">
          {empty}
        </Txt>
      ) : null}
    </Group>
  );
}

export function ManyChoices({
  title,
  note,
  allLabel,
  allSubtitle,
  choices,
  chosen,
  onChange,
}: {
  title: string;
  note?: string;
  allLabel: string;
  allSubtitle: string;
  choices: Pick[];
  chosen: string[];
  onChange: (ids: string[]) => void;
}) {
  const toggle = (id: string) =>
    onChange(chosen.includes(id) ? chosen.filter((one) => one !== id) : [...chosen, id]);
  return (
    <Group title={title} note={note}>
      <ListRow
        title={allLabel}
        subtitle={allSubtitle}
        icon={chosen.length === 0 ? 'checkmark.circle.fill' : 'circle'}
        selected={chosen.length === 0}
        onPress={() => onChange([])}
        chevron={false}
      />
      {choices.map((choice) => (
        <ListRow
          key={choice.id}
          title={choice.label}
          icon={chosen.includes(choice.id) ? 'checkmark.circle.fill' : 'circle'}
          selected={chosen.includes(choice.id)}
          onPress={() => toggle(choice.id)}
          chevron={false}
        />
      ))}
    </Group>
  );
}
