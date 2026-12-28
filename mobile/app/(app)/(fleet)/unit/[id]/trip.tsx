// One trip, addressed by its stable beginning: a new day read may give its interval another ID.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useAccess } from '@/api/access';
import { ApiError } from '@/api/client';
import { readFailure } from '@/api/failure';
import { useLoad, useSend } from '@/api/hooks';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { dayLabel, dayOf } from '@/lib/format';
import { useReducedMotion } from '@/lib/motion';
import { TrackMap } from '@/map';
import { RecordMissing } from '@/navigation/RecordMissing';
import { goTrack } from '@/navigation/routes';
import { tripByBegin } from '@/trips/chronology';
import { ReplayControls } from '@/trips/ReplayControls';
import { ReplayPoints } from '@/trips/ReplayPoints';
import { type ReplayWindow, windowOfTrip } from '@/trips/replay';
import { recallReplay, rememberReplay, replayKey } from '@/trips/replayMemory';
import { TripChronology } from '@/trips/TripChronology';
import { type PurposeChoice, TripFacts } from '@/trips/TripFacts';
import { TripSensors } from '@/trips/TripSensors';
import { useReplay } from '@/trips/useReplay';
import { Busy, Empty, Frame, Group, Page, Refusal, Txt } from '@/ui';

export default function TripScreen() {
  const params = useLocalSearchParams<{
    id: string;
    begin?: string | string[];
    day?: string | string[];
  }>();
  const { measurement: units, readerTimezone, base, me } = useSession();
  const zone = readerTimezone ?? undefined;
  const id = params.id;
  const begin = typeof params.begin === 'string' ? params.begin : '';
  const suppliedDay = typeof params.day === 'string' ? params.day : '';
  const day = suppliedDay || (Number.isNaN(Date.parse(begin)) ? '' : dayOf(new Date(begin), zone));
  const access = useAccess();
  const canWrite = access.can('card.write');

  const trips = useLoad('/v1/vehicles/{id}/trips', {
    params: { id },
    query: { day },
    skip: !day,
    trackLifecycle: true,
  });
  const thread = useLoad('/v1/vehicles/{id}/trips/thread', {
    params: { id },
    query: { begin },
    skip: !begin,
  });
  const trip = trips.pending ? null : tripByBegin(trips.data?.trips ?? [], begin);
  const track = useLoad('/v1/vehicles/{id}/track', {
    params: { id },
    query: { from: trip?.begin ?? begin, to: trip?.end ?? begin },
    skip: !trip,
  });
  const adding = useSend('post', '/v1/vehicles/{id}/trips/comments');
  const moving = useSend('post', '/v1/vehicles/{id}/trips/purpose');
  const [draft, setDraft] = useState('');
  const [savedPurpose, setSavedPurpose] = useState<{
    begin: string;
    purpose: 'business' | 'private' | null;
    answer: number;
  } | null>(null);
  // A read that started before acknowledgement may settle or render after it. Only an
  // answer from a later read-start generation can replace the acknowledged purpose.

  useEffect(() => {
    if (!savedPurpose || savedPurpose.answer >= trips.revision || trips.pending || trips.error)
      return;
    setSavedPurpose(null);
  }, [savedPurpose, trips.revision, trips.pending, trips.error]);

  const notFound = [trips.cause, thread.cause].some(
    (cause) => cause instanceof ApiError && cause.status === 404,
  );
  const recalculatedAway = Boolean(day && begin && trips.data && !trips.pending && !trip);
  const unavailable = notFound || recalculatedAway || (!begin && Boolean(day));
  useEffect(() => {
    if (unavailable) router.replace(goTrack(id, day));
  }, [unavailable, id, day]);

  const purpose = savedPurpose?.begin === begin ? savedPurpose.purpose : (trip?.purpose ?? null);
  const reload = () => {
    trips.reload();
    thread.reload();
  };
  const comment = async () => {
    const body = draft.trim();
    if (!body || !canWrite || adding.busy) return;
    const made = await adding.send({ params: { id }, body: { begin, body } });
    if (made === null) return feel.refused();
    setDraft((current) => (current === draft ? '' : current));
    reload();
    feel.done();
  };
  const choosePurpose = async (choice: PurposeChoice) => {
    if (!canWrite || moving.busy) return;
    const next = choice === 'unset' ? null : choice;
    const saved = await moving.send({ params: { id }, body: { begin, purpose: next } });
    if (saved === null) return feel.refused();
    // Only the server acknowledgement replaces the prior purpose on screen.
    setSavedPurpose({ begin, purpose: next, answer: trips.generation() });
    reload();
    feel.done();
  };
  const points = track.pending ? [] : (track.data?.points ?? []);
  const heading = useMemo(() => (day ? `Trip · ${dayLabel(day, zone)}` : 'Trip'), [day, zone]);
  const window = useMemo<ReplayWindow>(() => {
    if (trip) return windowOfTrip(trip);
    const at = Date.parse(begin);
    return Number.isFinite(at) ? { from: at, to: at } : { from: 0, to: 0 };
  }, [trip, begin]);
  const tripKey = replayKey(base ?? '', me?.id, id, `trip:${begin}`);
  const saved = recallReplay(tripKey);
  const replay = useReplay(points, window, saved);
  const reducedMotion = useReducedMotion();
  const windowKey = `${window.from}:${window.to}`;
  useEffect(() => {
    if (!trip || replay.key !== windowKey) return;
    rememberReplay(tripKey, {
      day,
      at: replay.clock.at,
      speed: replay.clock.speed,
      follow: replay.follow,
    });
  }, [
    trip,
    replay.key,
    windowKey,
    tripKey,
    day,
    replay.clock.at,
    replay.clock.speed,
    replay.follow,
  ]);

  if (trips.loading && !savedPurpose) return <Busy label="Asking the install for the trip…" />;
  if (unavailable)
    return (
      <RecordMissing fallback={goTrack(id, day)}>
        <Txt>This trip is no longer available. Returning to its day.</Txt>
      </RecordMissing>
    );
  if (!trip)
    return (
      <RecordMissing fallback={goTrack(id, day)}>
        {trips.error === null
          ? 'This trip is not on the install.'
          : readFailure(trips.error, trips.cause)}
      </RecordMissing>
    );

  return (
    <Page>
      <Stack.Screen options={{ title: heading }} />
      <Refusal inset>{trips.error}</Refusal>
      <TripFacts
        trip={trip}
        zone={zone}
        units={units}
        purpose={purpose}
        canWrite={canWrite}
        onPurpose={(choice) => void choosePurpose(choice)}
      />
      <Refusal inset>{moving.error ?? access.error}</Refusal>
      {track.error ? <Refusal inset>{track.error}</Refusal> : null}
      {track.pending && points.length === 0 ? (
        <Busy label="Asking for the route…" />
      ) : points.length > 0 ? (
        <Frame height={220}>
          <TrackMap
            points={points}
            cursor={replay.cursor}
            follow={replay.follow}
            reducedMotion={reducedMotion}
            fitLabel="Fit this trip"
          />
        </Frame>
      ) : (
        <Group title="Route">
          <Empty icon="map">
            {track.error ? 'The route could not be read.' : 'No positions were recorded.'}
          </Empty>
        </Group>
      )}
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
      {points.length > 0 ? (
        <ReplayPoints
          points={points}
          window={window}
          zone={zone}
          units={units}
          onSeek={replay.seek}
        />
      ) : null}
      <TripSensors
        // A changed unit, trip or signed-in person starts a fresh read and drops the earlier
        // trip's chosen sensors and values, even while its answer is still on the wire.
        key={`${base ?? ''}:${me?.id ?? ''}:${id}:${trip.begin}:${trip.end}`}
        unitId={id}
        trip={trip}
        zone={zone}
        measurement={units}
        at={replay.clock.at}
        onSeek={replay.seek}
      />
      {thread.error ? <Refusal inset>{thread.error}</Refusal> : null}
      {thread.data && !thread.pending ? (
        <TripChronology
          answer={thread.data}
          zone={zone}
          canWrite={canWrite}
          draft={draft}
          onDraft={setDraft}
          onPost={() => void comment()}
          busy={adding.busy}
          error={adding.error}
        />
      ) : !thread.error ? (
        <Busy label="Asking for comments, purpose and cards…" />
      ) : null}
    </Page>
  );
}
