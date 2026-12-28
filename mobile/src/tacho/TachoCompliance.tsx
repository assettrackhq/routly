// A driver's indicative compliance over a chosen period. Every figure shown is the install's
// answer; the phone only picks the window of days and draws it, saying what the reading does not
// weigh and which zone counted the days.
import { Stack } from 'expo-router';
import { type ReactNode, useEffect, useState } from 'react';
import { readFailure } from '@/api/failure';
import { usePoll, useWatching } from '@/api/hooks';
import type { TachoCompliance as Reading } from '@/api/schema';
import { useSession } from '@/api/session';
import { TACHO_SEVERITY } from '@/domain/meta';
import { dayStamp, instantAt } from '@/lib/format';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
import { Busy, Group, Inset, ListRow, Page, Pill, Refusal, Segments } from '@/ui';
import {
  COMPLIANCE_PERIODS,
  calendarDay,
  complianceBasisText,
  complianceGapsText,
  complianceWindow,
  DEFAULT_COMPLIANCE_PERIOD,
  dayTotalsText,
  gapNote,
  gapText,
  INDICATIVE_NOTE,
  measuredText,
  RULE_LABEL,
} from './labels';

function Opened({
  reading,
  error,
  picker,
}: {
  reading: Reading;
  error: string | null;
  picker: ReactNode;
}) {
  const zone = reading.timeZone;
  const gaps = reading.gaps;
  return (
    <Page>
      <Stack.Screen options={{ title: 'Compliance' }} />
      <Refusal inset>{error}</Refusal>
      {picker}
      <Group title="Reading" note={INDICATIVE_NOTE}>
        <ListRow
          title="Period"
          value={`${calendarDay(reading.from, zone)} – ${calendarDay(reading.to, zone)}`}
          chevron={false}
        />
        <ListRow title="Card files read" value={String(reading.files)} chevron={false} />
        <ListRow title="Days counted in" value={zone} chevron={false} />
        <ListRow
          title="Basis"
          subtitle={complianceBasisText(reading.files, zone)}
          chevron={false}
        />
      </Group>
      <Group
        title="Infringements"
        note="Each row pairs the minutes the server measured with the limit it measured them against."
      >
        {reading.infringements.length === 0 ? (
          <ListRow title="No infringements in this period" chevron={false} />
        ) : (
          reading.infringements.map((infringement, index) => {
            const severity = TACHO_SEVERITY[infringement.severity];
            return (
              <ListRow
                // biome-ignore lint/suspicious/noArrayIndexKey: infringements have no id and the same rule can repeat, so the server's order is the list
                key={`${infringement.rule}:${infringement.start}:${index}`}
                title={RULE_LABEL[infringement.rule]}
                subtitle={`${measuredText(infringement)} · ${infringement.message}`}
                untruncated
                trailing={<Pill label={severity.label} tone={severity.tone} />}
                icon={severity.icon}
                iconTone={severity.tone}
                chevron={false}
              />
            );
          })
        )}
      </Group>
      <Group
        title="Days without a file"
        note={gaps.length === 0 ? undefined : complianceGapsText(gaps, zone)}
      >
        {gaps.length === 0 ? (
          <ListRow title="Every day in this period is covered" chevron={false} />
        ) : (
          gaps.map((gap) => (
            <ListRow
              key={`${gap.from}:${gap.to}`}
              title={gapText(gap, zone)}
              subtitle={gapNote(gap)}
              icon="questionmark.circle"
              iconTone="warning"
              chevron={false}
            />
          ))
        )}
      </Group>
      <Group
        title="Daily totals"
        note="Minutes per activity for each covered day; a day no card file covers is a gap, never a rest."
      >
        {reading.days.length === 0 ? (
          <ListRow title="No covered days in this period" chevron={false} />
        ) : (
          reading.days.map((day) => (
            <ListRow
              key={day.date}
              title={calendarDay(day.date, zone)}
              subtitle={dayTotalsText(day)}
              untruncated
              chevron={false}
            />
          ))
        )}
      </Group>
    </Page>
  );
}

/**
 * Today on the install's calendar, refreshed when its local midnight passes while this screen is
 * focused, so a period open overnight starts asking for the new day's window.
 */
function useInstallDay(zone: string): string {
  const watching = useWatching();
  const [day, setDay] = useState(() => dayStamp(0, zone));
  useEffect(() => {
    const today = dayStamp(0, zone);
    if (day !== today) setDay(today);
    if (!watching) return;
    const midnight = instantAt(dayStamp(-1, zone), '00', zone);
    const timer = setTimeout(() => setDay(dayStamp(0, zone)), Math.max(0, midnight - Date.now()));
    return () => clearTimeout(timer);
  }, [day, watching, zone]);
  return day;
}

export function TachoCompliance({ id }: { id: string }) {
  const { organizationTimezone } = useSession();
  const [period, setPeriod] = useState(DEFAULT_COMPLIANCE_PERIOD);
  const today = useInstallDay(organizationTimezone);
  const { from, to: through } = complianceWindow(period, organizationTimezone, today);
  const reading = usePoll('/v1/tacho/drivers/{id}/compliance', {
    params: { id },
    query: { from, to: through },
    resetOnKeyChange: true,
    dropOnRefusal: true,
  });
  const picker = (
    <Inset>
      <Segments choices={COMPLIANCE_PERIODS} chosen={period} onChoose={setPeriod} label="Period" />
    </Inset>
  );
  if (reading.pending) {
    return (
      <Page>
        <Stack.Screen options={{ title: 'Compliance' }} />
        {picker}
        <Busy label="Reading the driver's card files…" />
      </Page>
    );
  }
  if (reading.error && !reading.data) {
    return (
      <RecordMissing fallback={to('tachograph')}>
        {readFailure(reading.error, reading.cause)}
      </RecordMissing>
    );
  }
  if (!reading.data) {
    return (
      <Page>
        <Stack.Screen options={{ title: 'Compliance' }} />
        {picker}
        <Busy label="Reading the driver's card files…" />
      </Page>
    );
  }
  return (
    <Opened
      key={id}
      reading={reading.data}
      error={reading.error ? readFailure(reading.error, reading.cause) : null}
      picker={picker}
    />
  );
}
