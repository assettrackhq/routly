// A night is read in the reader's zone, not the install's. Times are typed as HH:MM and only saved
// once both and the zone are ones the server accepts: a half-typed clock never reaches the set.
import { useEffect, useRef, useState } from 'react';
import { Switch } from 'react-native';
import type { QuietHours } from '@/api/schema';
import { Button, Group, Inset, ListRow, Refusal, RowField, Txt } from '@/ui';
import {
  deviceZone,
  isClock,
  isZone,
  nightHours,
  quietEmpty,
  quietOverMidnight,
} from './notifying';

interface Draft {
  from: string;
  to: string;
  zone: string;
  letCritical: boolean;
}

const draftOf = (quiet: QuietHours | null): Draft => ({
  from: quiet?.from ?? '22:00',
  to: quiet?.to ?? '07:00',
  zone: quiet?.zone ?? deviceZone(),
  letCritical: quiet?.letCritical ?? true,
});

export function QuietHoursSection({
  quiet,
  onChange,
}: {
  quiet: QuietHours | null;
  onChange: (quiet: QuietHours | null) => void;
}) {
  const [draft, setDraft] = useState(() => draftOf(quiet));
  const key = JSON.stringify(quiet);
  const seen = useRef(key);
  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    setDraft(draftOf(quiet));
  }, [key, quiet]);

  const zone = draft.zone.trim();
  const valid = isClock(draft.from) && isClock(draft.to) && isZone(zone);
  const next: QuietHours = { from: draft.from, to: draft.to, zone, letCritical: draft.letCritical };
  const changed =
    quiet === null ||
    quiet.from !== next.from ||
    quiet.to !== next.to ||
    quiet.zone !== next.zone ||
    quiet.letCritical !== next.letCritical;
  const equal = quietEmpty(next);
  const overnight = quietOverMidnight(next);

  const toggle = (on: boolean) => {
    if (!on) {
      onChange(null);
      return;
    }
    onChange(nightHours(zone && isZone(zone) ? zone : deviceZone()));
  };

  return (
    <>
      <Group title="Quiet hours" note="Alarms in that time are skipped, not delivered later.">
        <ListRow
          title="Quiet hours"
          subtitle="A time when nothing reaches you"
          trailing={
            <Switch
              accessibilityLabel="Quiet hours"
              value={quiet !== null}
              onValueChange={toggle}
            />
          }
          chevron={false}
        />
        {quiet === null ? null : (
          <>
            <RowField
              label="From"
              value={draft.from}
              onChangeText={(from) => setDraft((held) => ({ ...held, from }))}
              placeholder="HH:MM"
            />
            <RowField
              label="To"
              value={draft.to}
              onChangeText={(to) => setDraft((held) => ({ ...held, to }))}
              placeholder="HH:MM"
            />
            <RowField
              label="Zone"
              value={draft.zone}
              onChangeText={(zoneText) => setDraft((held) => ({ ...held, zone: zoneText }))}
              placeholder="Europe/Berlin"
            />
            <ListRow
              title="Let critical alarms through"
              subtitle="Critical alarms still alert during quiet hours"
              trailing={
                <Switch
                  accessibilityLabel="Let critical alarms through"
                  value={draft.letCritical}
                  onValueChange={(letCritical) => setDraft((held) => ({ ...held, letCritical }))}
                />
              }
              chevron={false}
            />
          </>
        )}
      </Group>
      {quiet === null ? null : (
        <Inset>
          {valid ? (
            <Txt face="footnote" tone="muted">
              {equal
                ? 'Equal times mean no quiet hours.'
                : overnight
                  ? `Quiet hours run from ${next.from} to ${next.to}, over midnight, in ${zone}.`
                  : `Quiet hours run from ${next.from} to ${next.to} in ${zone}.`}
            </Txt>
          ) : (
            <Refusal>
              Times must be HH:MM from 00:00 to 23:59, and the zone a name like Europe/Berlin.
            </Refusal>
          )}
          <Button
            label="Use this phone's zone"
            kind="plain"
            onPress={() => setDraft((held) => ({ ...held, zone: deviceZone() }))}
          />
          <Button
            label="Save quiet hours"
            disabled={!valid || !changed}
            onPress={() => {
              if (valid) onChange(next);
            }}
          />
        </Inset>
      )}
    </>
  );
}
