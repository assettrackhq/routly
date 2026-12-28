// A local day of one unit. Each trip opens its own begin-addressed detail; the map holds the
// whole day's exact returned positions while replay plays them back on one clock.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { memo, useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useLoad } from '@/api/hooks';
import type { Measurement, Trip } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { placed } from '@/domain/meta';
import {
  dayChoices,
  dayLabel,
  dayStamp,
  dayWindow,
  distance,
  duration,
  speed,
  time,
} from '@/lib/format';
import { useReducedMotion } from '@/lib/motion';
import { TrackMap } from '@/map';
import { dayParam } from '@/navigation/params';
import { goTrip } from '@/navigation/routes';
import { GUTTER, SPACE } from '@/theme';
import { ReplayCompare } from '@/trips/ReplayCompare';
import { ReplayControls } from '@/trips/ReplayControls';
import { ReplayPoints } from '@/trips/ReplayPoints';
import { type ReplayWindow, savedAtMoment, windowOfDay } from '@/trips/replay';
import { recallReplay, rememberReplay, replayKey } from '@/trips/replayMemory';
import { useReplay } from '@/trips/useReplay';
import { Busy, Chips, Empty, Group, ListRow, Refusal, TownsCredit, Txt } from '@/ui';

/**
 * The day as the inclusive track window in the reader's zone, whatever the day's DST length.
 */
const windowOf = (day: string, zone?: string): { from: string; to: string } => dayWindow(day, zone);

const TripRow = memo(function TripRow({
  trip,
  units,
  zone,
  onOpen,
}: {
  trip: Trip;
  units: Measurement;
  zone?: string;
  onOpen: (begin: string) => void;
}) {
  return (
    <ListRow
      title={`${time(trip.begin, zone)} – ${time(trip.end, zone)}`}
      subtitle={[
        trip.driver?.name,
        `${trip.startAddress ?? 'Somewhere'} → ${trip.endAddress ?? 'somewhere'}`,
      ]
        .filter(Boolean)
        .join(' · ')}
      trailing={
        <View style={{ alignItems: 'flex-end' }}>
          <Txt face="subhead" tabular>
            {distance(trip.distanceKm, units)}
          </Txt>
          <Txt face="caption" tone="muted" tabular>
            {speed(trip.maxSpeedKmh, units)} max
          </Txt>
        </View>
      }
      onPress={() => onOpen(trip.begin)}
    />
  );
});

export default function Track() {
  const {
    id,
    day: linkedDay,
    at: linkedAt,
  } = useLocalSearchParams<{
    id: string;
    day?: string | string[];
    at?: string | string[];
  }>();
  const { measurement: units, readerTimezone, base, me } = useSession();
  const zone = readerTimezone ?? undefined;
  const today = dayStamp(0, zone);
  // Built from today, not from whenever the module loaded: a phone left open overnight would
  // otherwise go on offering yesterday as 'Today'.
  const recent = useMemo(() => dayChoices(LIMITS.historyDays, zone, today), [zone, today]);
  // Remembered per person, install and unit: coming back restores the day last replayed.
  const lastKey = replayKey(base ?? '', me?.id, id, 'day-last');
  const remembered = recallReplay(lastKey);
  const selected = dayParam(
    linkedDay ?? remembered?.day,
    recent.map((choice) => choice.value),
    today,
  );
  // An event link can name an older day than the recent picker; make that exact selection visible.
  const choices =
    selected === today || recent.some((choice) => choice.value === selected)
      ? recent
      : [...recent, { value: selected, label: dayLabel(selected, zone) }];
  const [day, setDay] = useState(selected);
  // A message handoff names its exact moment only for the initial restoration on the day the
  // link belongs to; a later day change keeps that day's own remembered position.
  const [link, setLink] = useState<{ day: string; at: string | string[] } | null>(() => {
    if (typeof linkedAt !== 'string' && !Array.isArray(linkedAt)) return null;
    const moment = Date.parse(typeof linkedAt === 'string' ? linkedAt : (linkedAt[0] ?? ''));
    return Number.isFinite(moment) ? { day: selected, at: linkedAt } : null;
  });
  // A cold link restores its local-day window; an omitted or unknown day keeps today's default.
  useEffect(() => {
    setDay(selected);
    if (linkedDay !== selected) router.setParams({ day: selected });
  }, [selected, linkedDay]);
  useEffect(() => {
    if (link && link.day !== day) setLink(null);
  }, [link, day]);

  const trips = useLoad('/v1/vehicles/{id}/trips', {
    params: { id },
    query: { day },
    resetOnKeyChange: true,
  });
  const span = useMemo(() => windowOf(day, zone), [day, zone]);
  const track = useLoad('/v1/vehicles/{id}/track', {
    params: { id },
    query: span,
    resetOnKeyChange: true,
  });
  const unit = useLoad('/v1/vehicles/{id}', { params: { id } });
  // A day with no driving still has a place: where the unit stands, not the map's opening view.
  const here =
    unit.data && placed(unit.data)
      ? { lat: unit.data.position.latitude, lon: unit.data.position.longitude }
      : null;

  const list = trips.pending ? [] : (trips.data?.trips ?? []);
  const driven = list.reduce((sum, trip) => sum + trip.distanceKm, 0);
  const idle = list.reduce((sum, trip) => sum + trip.idleMs, 0);
  // A pending day shows no returned positions yet, so no old position is ever held as current.
  const points = track.pending ? [] : (track.data?.points ?? []);
  const window = useMemo<ReplayWindow>(() => windowOfDay(day, zone), [day, zone]);
  const dayKey = replayKey(base ?? '', me?.id, id, `day:${day}`);
  const saved = recallReplay(dayKey);
  const replay = useReplay(
    points,
    window,
    savedAtMoment(day, saved, link?.day === day ? link.at : undefined),
  );
  const reducedMotion = useReducedMotion();
  const windowKey = `${window.from}:${window.to}`;

  useEffect(() => {
    if (replay.key !== windowKey) return;
    const state = {
      day,
      at: replay.clock.at,
      speed: replay.clock.speed,
      follow: replay.follow,
    };
    rememberReplay(lastKey, state);
    rememberReplay(dayKey, state);
  }, [
    replay.key,
    windowKey,
    day,
    replay.clock.at,
    replay.clock.speed,
    replay.follow,
    lastKey,
    dayKey,
  ]);

  return (
    <View style={{ flex: 1 }}>
      {/* The chips name the day; a title would repeat them over the map's street names. */}
      <Stack.Screen options={{ title: 'Route', headerTitle: '' }} />
      <View style={{ height: 280 }}>
        <TrackMap
          points={points}
          pin={list.length ? null : here}
          cursor={replay.cursor}
          follow={replay.follow}
          reducedMotion={reducedMotion}
        />
      </View>
      <View style={{ paddingVertical: SPACE.md }}>
        <Chips
          choices={choices}
          chosen={day}
          label="Day"
          onChoose={(picked) => {
            const next = picked ?? today;
            setLink(null);
            setDay(next);
            router.setParams(link ? { day: next, at: undefined } : { day: next });
          }}
        />
      </View>
      <ScrollView
        contentContainerStyle={{ paddingBottom: GUTTER, gap: SPACE.md }}
        contentInsetAdjustmentBehavior="automatic"
      >
        <Refusal inset>{trips.error}</Refusal>
        <Refusal inset>{track.error}</Refusal>
        <ReplayControls
          window={window}
          zone={zone}
          units={units}
          clock={replay.clock}
          frames={replay.frames}
          reading={replay.reading}
          follow={replay.follow}
          onToggle={replay.toggle}
          onSeek={replay.seek}
          onSpeed={replay.setSpeed}
          onSkip={replay.skip}
          onFollow={replay.setFollow}
        />
        <ReplayPoints
          points={points}
          window={window}
          zone={zone}
          units={units}
          onSeek={replay.seek}
        />
        <ReplayCompare
          primary={{ id, name: unit.data?.name ?? id, points }}
          window={window}
          at={replay.clock.at}
          zone={zone}
          units={units}
        />
        {trips.pending ? (
          <Busy label="Asking the install for the day…" />
        ) : !trips.data && trips.error ? (
          <Empty icon="map">This day could not be read. Reconnect and try again.</Empty>
        ) : list.length === 0 ? (
          <Empty icon="map">It did not move on this day.</Empty>
        ) : (
          <>
            <Group title={`${list.length} ${list.length === 1 ? 'trip' : 'trips'}`}>
              {list.map((trip) => (
                <TripRow
                  key={trip.begin}
                  trip={trip}
                  units={units}
                  zone={zone}
                  onOpen={(begin) => router.push(goTrip(id, day, begin))}
                />
              ))}
            </Group>
            <Txt face="footnote" tone="muted" align="center" tabular>
              {distance(driven, units)} · {duration(idle)} idling
            </Txt>
            <TownsCredit />
          </>
        )}
      </ScrollView>
    </View>
  );
}
