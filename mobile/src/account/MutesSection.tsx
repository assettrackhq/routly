// What this person has muted and the way to start another: a unit, an event type, a type on one
// unit, or everything, until a chosen span or until taken off. A mute is skipped, never queued.
import type { Mute } from '@/api/schema';
import { eventLabel } from '@/domain/meta';
import { dateTime } from '@/lib/format';
import { ask, Button, Group, Inset, ListRow, Txt } from '@/ui';
import {
  addMute,
  dropMute,
  liveMutes,
  MUTE_SPANS,
  muteKey,
  muteLabel,
  muteUntil,
} from './notifying';

interface Pick<T> {
  label: string;
  value: T;
}

const pick = <T,>(title: string, choices: Pick<T>[], then: (value: T) => void) => {
  if (choices.length === 0) return;
  ask(
    title,
    choices.map((choice) => ({ label: choice.label })),
    (at) => {
      const choice = at === null ? undefined : choices[at];
      if (choice) then(choice.value);
    },
  );
};

type Kind = 'all' | 'type' | 'unit' | 'both';
type Target = { unitId: string | null; type: string | null };

export function MutesSection({
  mutes,
  units,
  types,
  zone,
  onChange,
}: {
  mutes: Mute[];
  units: { id: string; name: string }[];
  types: string[];
  zone?: string;
  onChange: (change: (mutes: Mute[]) => Mute[]) => void;
}) {
  const now = new Date();
  const live = liveMutes(mutes, now);
  const unitName = (id: string) => units.find((unit) => unit.id === id)?.name ?? id;
  const typeName = (type: string) => eventLabel(type);
  const unitChoices: Pick<string>[] = units.map((unit) => ({ label: unit.name, value: unit.id }));
  const typeChoices: Pick<string>[] = types.map((type) => ({ label: typeName(type), value: type }));
  const kinds: Pick<Kind>[] = [
    { label: 'Everything', value: 'all' },
    ...(typeChoices.length > 0 ? [{ label: 'An event type', value: 'type' as const }] : []),
    ...(unitChoices.length > 0 ? [{ label: 'One unit', value: 'unit' as const }] : []),
    ...(typeChoices.length > 0 && unitChoices.length > 0
      ? [{ label: 'One type on one unit', value: 'both' as const }]
      : []),
  ];

  const chooseDuration = (target: Target) => {
    const spans = MUTE_SPANS.map((span) => ({ label: span.label, value: span }));
    pick('Mute until when?', spans, (span) => {
      onChange((held) =>
        addMute(liveMutes(held, new Date()), { ...target, until: muteUntil(span.value) }),
      );
    });
  };

  const add = () => {
    pick('What should be muted?', kinds, (kind) => {
      if (kind === 'all') return chooseDuration({ unitId: null, type: null });
      if (kind === 'type') {
        return pick('Which event type?', typeChoices, (type) =>
          chooseDuration({ unitId: null, type }),
        );
      }
      if (kind === 'unit') {
        return pick('Which unit?', unitChoices, (unitId) => chooseDuration({ unitId, type: null }));
      }
      return pick('Which event type?', typeChoices, (type) =>
        pick('Which unit?', unitChoices, (unitId) => chooseDuration({ unitId, type })),
      );
    });
  };

  return (
    <>
      <Group
        title="Muted"
        note="Muted alarms are skipped, not delivered later. Tap a mute to take it off."
      >
        {live.length === 0 ? (
          <ListRow title="Nothing is muted" chevron={false} />
        ) : (
          live.map((mute) => (
            <ListRow
              key={muteKey(mute)}
              title={muteLabel(mute, unitName, typeName)}
              subtitle={mute.until ? `Until ${dateTime(mute.until, zone)}` : 'Until removed'}
              value="Remove"
              onPress={() => onChange((held) => dropMute(held, mute))}
              chevron={false}
            />
          ))
        )}
      </Group>
      <Inset>
        <Button label="Add a mute" kind="tinted" onPress={add} />
        <Txt face="footnote" tone="muted">
          A mute can also be started from an event, without changing its review.
        </Txt>
      </Inset>
    </>
  );
}
