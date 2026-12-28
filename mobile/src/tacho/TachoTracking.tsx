// Turning a vehicle unit's tachograph tracking on or off. Whether a unit is tracked comes from
// the install's due list, read page by page; the screen changes only after the server answers.
import { Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { ApiError } from '@/api/client';
import { readFailure } from '@/api/failure';
import { useLoad } from '@/api/hooks';
import type { TachoDue } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { feel } from '@/lib/feel';
import { dayChoices, dayStamp } from '@/lib/format';
import { GUTTER } from '@/theme';
import { ask, Group, Inset, ListRow, Page, Refusal, Txt, unitTitle } from '@/ui';
import { calendarDay } from './labels';
import { deleteTracking, putTracking, trackedVehicles, trackingFailure } from './tracking';

interface UnitRef {
  id: string;
  title: string;
}

export function TachoTracking() {
  const { base, lost, organizationTimezone } = useSession();
  const access = useAccess();
  const decision = accessDecision(access, 'tacho.upload');
  const canWrite = decision.state === 'ready';
  const fleet = useLoad('/v1/vehicles', { dropOnRefusal: true });
  const [tracked, setTracked] = useState<TachoDue[] | null>(null);
  const [reading, setReading] = useState(true);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const alive = useRef(true);
  const pendingRef = useRef(false);
  const lostRef = useRef(lost);
  lostRef.current = lost;
  const zone = organizationTimezone;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setReading(true);
    setTracked(null);
    setStale(false);
    trackedVehicles(base, controller.signal)
      .then((rows) => {
        if (cancelled) return;
        setTracked(rows);
        setStale(false);
        setError(null);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        if (reason instanceof ApiError && reason.status === 401) lostRef.current();
        setError(trackingFailure(reason));
      })
      .finally(() => {
        if (!cancelled) setReading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [base]);

  const fleetList = fleet.data?.vehicles ?? [];
  const fleetById = new Map(fleetList.map((unit) => [unit.id, unit]));
  const titleOf = (due: TachoDue): string => {
    const unit = fleetById.get(due.id);
    return unit ? unitTitle(unit) : due.name;
  };
  const trackedIds = new Set((tracked ?? []).map((due) => due.id));
  const untracked = fleetList.filter((unit) => !trackedIds.has(unit.id));
  const known = tracked !== null && !reading && pending === null && !stale;

  const readAgain = async () => {
    if (pendingRef.current) return;
    setReading(true);
    setError(null);
    try {
      const rows = await trackedVehicles(base);
      if (!alive.current) return;
      setTracked(rows);
      setStale(false);
    } catch (reason) {
      if (!alive.current) return;
      if (reason instanceof ApiError && reason.status === 401) lostRef.current();
      setError(trackingFailure(reason));
    } finally {
      if (alive.current) setReading(false);
    }
  };

  const apply = async (unit: UnitRef, change: { kind: 'day'; day: string } | { kind: 'off' }) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(unit.id);
    setError(null);
    try {
      try {
        if (change.kind === 'off') await deleteTracking(base, unit.id);
        else await putTracking(base, unit.id, change.day);
      } catch (reason) {
        if (!alive.current) return;
        if (reason instanceof ApiError && reason.status === 401) lostRef.current();
        setError(trackingFailure(reason));
        feel.refused();
        return;
      }
      try {
        const rows = await trackedVehicles(base);
        if (!alive.current) return;
        setTracked(rows);
        setStale(false);
        feel.done();
      } catch (reason) {
        // The install accepted the change; only the read-back failed. Keep the accepted status
        // separate so the user retries the read instead of repeating the write.
        if (!alive.current) return;
        if (reason instanceof ApiError && reason.status === 401) lostRef.current();
        setStale(true);
        setError(trackingFailure(reason));
      }
    } finally {
      pendingRef.current = false;
      if (alive.current) setPending(null);
    }
  };

  const askDay = (unit: UnitRef, starting: boolean) => {
    const choices = dayChoices(LIMITS.tachoTrackingDays, zone, dayStamp(0, zone));
    ask(
      starting ? `Start tracking ${unit.title}` : `Move start day for ${unit.title}`,
      choices.map(({ label }) => ({ label })),
      (at) => {
        if (at === null) return;
        const day = choices[at]?.value;
        if (day) void apply(unit, { kind: 'day', day });
      },
    );
  };

  const confirmStop = (unit: UnitRef) => {
    ask(
      `Stop tracking ${unit.title}`,
      [{ label: 'Stop tracking', destructive: true }],
      (at) => {
        if (at === 0) void apply(unit, { kind: 'off' });
      },
      'The files stay on the install. The next matched vehicle-unit file starts tracking again.',
    );
  };

  const askTracked = (due: TachoDue, title: string) => {
    ask(
      title,
      [{ label: 'Move start day' }, { label: 'Stop tracking', destructive: true }],
      (at) => {
        if (at === 0) askDay({ id: due.id, title }, false);
        else if (at === 1) confirmStop({ id: due.id, title });
      },
    );
  };

  return (
    <Page>
      <Stack.Screen options={{ title: 'Unit tracking' }} />
      {!canWrite && decision.message ? <Refusal inset>{decision.message}</Refusal> : null}
      {fleet.error ? <Refusal inset>{readFailure(fleet.error, fleet.cause)}</Refusal> : null}
      {error ? <Refusal inset>{error}</Refusal> : null}
      <Group
        title="Tracked units"
        note="Read from the due list the install answers. Tap a unit to move its start day or stop tracking."
      >
        {(tracked === null || stale) && reading ? (
          <ListRow title="Reading tracked units…" chevron={false} />
        ) : null}
        {tracked === null && !reading ? (
          <>
            <ListRow title="Tracked units could not be read" chevron={false} />
            <ListRow title="Try again" onPress={() => void readAgain()} />
          </>
        ) : null}
        {stale && !reading ? (
          <>
            <ListRow
              title="The change reached the install, but tracked units could not be read"
              chevron={false}
            />
            <ListRow
              title="Reload tracked units"
              subtitle="Reads the due list again without sending the change"
              onPress={() => void readAgain()}
            />
          </>
        ) : null}
        {tracked !== null && tracked.length === 0 ? (
          <ListRow title="No vehicle unit is tracked yet" chevron={false} />
        ) : null}
        {(tracked ?? []).map((due) => {
          const title = titleOf(due);
          return (
            <ListRow
              key={due.id}
              title={title}
              subtitle={`Tracked from ${calendarDay(due.trackedFrom, zone)}`}
              onPress={canWrite && known ? () => askTracked(due, title) : undefined}
            />
          );
        })}
      </Group>
      <Group title="Vehicle units" note="Tap a unit and choose the day tracking starts from.">
        {fleet.loading ? <ListRow title="Reading vehicle units…" chevron={false} /> : null}
        {!fleet.loading && !fleet.error && fleetList.length === 0 ? (
          <ListRow title="No vehicle units on this install" chevron={false} />
        ) : null}
        {!fleet.loading && untracked.length === 0 && fleetList.length > 0 && tracked !== null ? (
          <ListRow title="Every vehicle unit is tracked" chevron={false} />
        ) : null}
        {tracked !== null
          ? untracked.map((unit) => {
              const title = unitTitle(unit);
              return (
                <ListRow
                  key={unit.id}
                  title={title}
                  subtitle="Not tracked"
                  onPress={
                    canWrite && known ? () => askDay({ id: unit.id, title }, true) : undefined
                  }
                />
              );
            })
          : null}
      </Group>
      {pending ? (
        <Inset>
          <Txt face="footnote" tone="muted" style={{ paddingHorizontal: GUTTER }}>
            Sending the change to the install…
          </Txt>
        </Inset>
      ) : null}
    </Page>
  );
}
