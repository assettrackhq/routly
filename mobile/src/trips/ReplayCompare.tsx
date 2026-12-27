// Several units on one replay clock: every compared unit reads the same window, a unit that fails
// is named while the others keep playing, and adding one past the stated limit is refused.
import { useState } from 'react';
import { View } from 'react-native';
import { useLoad } from '@/api/hooks';
import type { Measurement, TrackPoint } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { ask, Button, Group, Refusal, Txt } from '@/ui';
import { addReplayUnit, type ReplayReading, type ReplayWindow, readingAt } from './replay';
import { readingLine } from './replayText';

export interface ReplayCompareProps {
  primary: { id: string; name: string; points: readonly TrackPoint[] };
  window: ReplayWindow;
  at: number;
  zone?: string;
  units: Measurement;
}

function UnitLine({ name, line, error }: { name: string; line: string; error?: boolean }) {
  const { c } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${name}: ${line}`}
      style={{
        paddingHorizontal: GUTTER,
        paddingVertical: SPACE.sm,
        gap: 2,
        borderBottomWidth: 1,
        borderColor: c.border,
      }}
    >
      <Txt face="subhead" weight="600">
        {name}
      </Txt>
      <Txt face="footnote" tone={error ? 'danger' : 'muted'} tabular>
        {line}
      </Txt>
    </View>
  );
}

function ComparedUnit({
  id,
  name,
  window,
  at,
  zone,
  units,
}: {
  id: string;
  name: string;
  window: ReplayWindow;
  at: number;
  zone?: string;
  units: Measurement;
}) {
  const query = {
    from: new Date(window.from).toISOString(),
    to: new Date(window.to).toISOString(),
  };
  const track = useLoad('/v1/vehicles/{id}/track', {
    params: { id },
    query,
    resetOnKeyChange: true,
  });
  if (track.error) {
    return <UnitLine name={name} line={`Could not read this unit: ${track.error}`} error />;
  }
  if (track.pending && !track.data) {
    return <UnitLine name={name} line={`Reading ${name}…`} />;
  }
  const points = track.pending ? [] : (track.data?.points ?? []);
  const reading = readingAt(points, window, at);
  return <UnitLine name={name} line={readingLine(reading, zone, units, reading.gap)} />;
}

export function ReplayCompare({ primary, window, at, zone, units }: ReplayCompareProps) {
  const fleet = useLoad('/v1/vehicles');
  const [others, setOthers] = useState<string[]>([]);
  const [refusal, setRefusal] = useState<string | null>(null);
  const names = new Map((fleet.data?.vehicles ?? []).map((unit) => [unit.id, unit.name]));
  const candidates = (fleet.data?.vehicles ?? []).filter(
    (unit) => unit.id !== primary.id && !others.includes(unit.id),
  );
  const primaryReading: ReplayReading = readingAt(primary.points, window, at);
  const onClock = [primary.id, ...others];
  const add = () => {
    if (onClock.length >= LIMITS.replayUnits) {
      setRefusal(addReplayUnit(onClock, 'another unit').refused);
      return;
    }
    if (candidates.length === 0) return;
    ask(
      'Compare on this clock',
      candidates.map((unit) => ({ label: unit.name })),
      (picked) => {
        const unit = picked === null ? undefined : candidates[picked];
        if (!unit) return;
        const result = addReplayUnit(onClock, unit.id);
        if (result.refused) {
          setRefusal(result.refused);
          return;
        }
        setRefusal(null);
        setOthers((held) => (held.includes(unit.id) ? held : [...held, unit.id]));
      },
    );
  };
  return (
    <>
      <Group
        title={`On one clock · ${onClock.length}/${LIMITS.replayUnits}`}
        note="Each unit is read at the same replay moment; tap Remove to take it off the clock."
      >
        <UnitLine
          name={primary.name}
          line={readingLine(primaryReading, zone, units, primaryReading.gap)}
        />
        {others.map((id) => (
          <View key={id}>
            <ComparedUnit
              id={id}
              name={names.get(id) ?? id}
              window={window}
              at={at}
              zone={zone}
              units={units}
            />
            <View style={{ paddingHorizontal: GUTTER, paddingBottom: SPACE.sm }}>
              <Button
                label={`Remove ${names.get(id) ?? id}`}
                kind="plain"
                onPress={() => setOthers((held) => held.filter((heldId) => heldId !== id))}
              />
            </View>
          </View>
        ))}
        <View style={{ paddingHorizontal: GUTTER, paddingBottom: SPACE.sm }}>
          <Button
            label="Compare another unit"
            kind="plain"
            disabled={candidates.length === 0 && onClock.length < LIMITS.replayUnits}
            onPress={add}
          />
        </View>
      </Group>
      {refusal ? <Refusal inset>{refusal}</Refusal> : null}
    </>
  );
}
