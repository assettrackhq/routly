// One unit: its camera on top when it is online, the three things asked of a unit most (live, the
// day's trips, a moment near it), what is wrong with it if anything is, then the numbers a reviewer reads before deciding.
import { type Href, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { View } from 'react-native';
import { readFailure } from '@/api/failure';
import { usePoll } from '@/api/hooks';
import type { UnitView } from '@/api/schema';
import { useSession } from '@/api/session';
import { UnitCommandsEntry } from '@/commands/UnitCommandsEntry';
import { CAMERA_STATUS, cameraLine } from '@/domain/camera';
import { usableChannels } from '@/domain/channels';
import { SD_STATUS, UNIT_STATUS } from '@/domain/meta';
import { go } from '@/flows/go';
import { bytes, dayStamp, distance, duration, since, speed } from '@/lib/format';
import { dateTime } from '@/lib/readerTime';
import { FleetMap } from '@/map';
import { LiveView } from '@/media';
import { RecordMissing } from '@/navigation/RecordMissing';
import { goLive, goMessages, goRecordings, goTrack, to } from '@/navigation/routes';
import { UnitSensorSources } from '@/provenance/UnitSensorSources';
import { SensorReadingRow } from '@/sensors/SensorReadingRow';
import { SPACE } from '@/theme';
import type { SFSymbol } from '@/ui';
import {
  Busy,
  Button,
  Chips,
  Empty,
  Group,
  Icon,
  Inset,
  ListRow,
  Page,
  Pill,
  Refusal,
  Row,
  Tap,
  TownsCredit,
  Txt,
} from '@/ui';
import { needsGroups, viewsOf } from '@/unitViews/model';
import { UnitViewCards } from '@/unitViews/UnitViewCards';
import { useNativeReach } from '@/unitViews/useNativeReach';

export const STANDARD_VIEW = 'standard';

export default function UnitScreen() {
  const {
    id,
    'view-id': requestedId,
    native: nativeParameter,
  } = useLocalSearchParams<{
    id: string;
    'view-id'?: string;
    native?: string;
  }>();
  const { measurement: units, readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const views = usePoll('/v1/unit-views');
  const groups = usePoll('/v1/unit-groups');
  const applicable =
    views.error || groups.error
      ? undefined
      : viewsOf(views.data?.views ?? [], id, groups.data?.groups ?? []);
  // The request keys the current choice; there is no local saved-view state to reorder or mutate.
  // A local navigation choice, kept outside the opaque namespace of saved-view IDs.
  const native = nativeParameter === '1';
  const chosen = typeof requestedId === 'string' ? requestedId : STANDARD_VIEW;
  const saved = (native ? undefined : applicable)?.find((view: UnitView) => view.id === chosen);
  const standard =
    native ||
    (chosen === STANDARD_VIEW && !saved && Boolean(views.error || (views.data && !views.loading)));
  const awaitingMembership = !standard && groups.loading && needsGroups(views.data?.views, chosen);
  const deleted = native ? undefined : views.data?.deleted.find((view) => view.id === chosen);
  const select = (next: string | null) => {
    if (next)
      router.push({
        pathname: '/unit/[id]',
        params: { id, ...(next === STANDARD_VIEW && standard ? {} : { 'view-id': next }) },
      });
  };
  const {
    data: loaded,
    error,
    cause,
    loading,
    pending,
  } = usePoll('/v1/vehicles/{id}', {
    params: { id },
  });
  const router = useRouter();
  const sensors = usePoll('/v1/vehicles/{id}/sensors', { params: { id } });
  const messages = goMessages(id, dayStamp(0, zone));
  // A changed route keeps the previous answer until its own read lands; it must not drive reach
  // or the page. A same-unit failed poll keeps the last answer with an inline refusal, but not a
  // live connection or reach probe that would pass it off as current.
  const current = pending || loaded?.id !== id ? null : loaded;
  const connected = !error && current?.connected === true;
  const reach = useNativeReach(id, standard && !deleted, connected);

  if (deleted) {
    return (
      <Page>
        <RecordMissing fallback={{ pathname: '/unit/[id]', params: { id, native: '1' } }}>
          <Txt face="title2">{deleted.name}</Txt>
          <Txt>
            This view was deleted {dateTime(deleted.deletedAt, zone)}. The console can restore it.
          </Txt>
        </RecordMissing>
      </Page>
    );
  }

  if (loading || pending) return <Busy label="Asking the install for this unit…" />;
  if (!current) {
    if (!error && loaded) return <Busy label="Asking the install for this unit…" />;
    return (
      <RecordMissing fallback={to('fleet')}>
        {readFailure(error ?? 'This unit is not on the install.', cause)}
      </RecordMissing>
    );
  }

  const unit = current;
  const status = UNIT_STATUS[unit.status];
  const sd = SD_STATUS[unit.cameraSd];
  const [first] = usableChannels(unit);
  const live = !error && unit.connected && first !== undefined;
  const wrong = cameraLine(unit, since);
  const camera = CAMERA_STATUS[unit.cameraHealth.status];
  const actions: { label: string; icon: SFSymbol; href: Href; off?: boolean }[] = [
    {
      label: 'Live',
      icon: 'video.fill',
      href: goLive(id, first?.n),
      off: !live,
    },
    {
      label: 'Trips',
      icon: 'point.topleft.down.to.point.bottomright.curvepath',
      href: goTrack(id, dayStamp(0, zone)),
    },
    { label: 'Find', icon: 'scope', href: { pathname: '/find', params: { unit: id } } },
  ];

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          // The name heads the page under the picture; over the map it would sit on the street
          // names. `title` still names the back button of the screens this one opens.
          title: unit.name,
          headerTitle: '',
          headerRight: () => (
            <Tap onPress={go({ pathname: '/unit/[id]/settings', params: { id } })} label="Settings">
              <Icon name="gearshape" size={20} tone="accent" />
            </Tap>
          ),
        }}
      />
      {/* The picture is the top of the screen, not a card in it: live where the camera can give it,
          otherwise where the unit is. */}
      {standard ? (
        <View style={{ height: 230 }}>
          {live ? (
            <LiveView stream={{ vehicleId: unit.id, channel: first.n }} style={{ flex: 1 }} />
          ) : (
            <FleetMap units={[unit]} selectedId={unit.id} fitLabel="Centre the vehicle" />
          )}
        </View>
      ) : null}
      <Page>
        <Chips
          label="Unit view"
          choices={[
            ...(applicable?.some((view) => view.id === STANDARD_VIEW)
              ? []
              : [{ value: STANDARD_VIEW, label: 'Standard' }]),
            ...(applicable?.map((view: UnitView) => ({ value: view.id, label: view.name })) ?? []),
          ]}
          chosen={native ? null : chosen}
          onChoose={select}
        />
        {views.error ? <Refusal>{readFailure(views.error, views.cause)}</Refusal> : null}
        {groups.error ? <Refusal>{readFailure(groups.error, groups.cause)}</Refusal> : null}
        {!standard && !views.error && !groups.error ? (
          <View>
            {views.loading || awaitingMembership ? (
              <Busy label="Asking the install for this view…" />
            ) : saved ? (
              <UnitViewCards view={saved} unit={unit} />
            ) : (
              <Empty>
                This saved view is not available for this unit. Return to Standard to choose
                another.
              </Empty>
            )}
          </View>
        ) : null}
        {standard ? (
          <>
            {error ? (
              <Inset>
                <Refusal inset>{readFailure(error, cause)}</Refusal>
              </Inset>
            ) : null}
            <Inset gap={SPACE.xs}>
              <Row between top>
                <View style={{ flex: 1 }}>
                  <Txt face="title2" numberOfLines={2} heading>
                    {unit.name}
                  </Txt>
                  <Txt face="subhead" tone="muted">
                    {[unit.plate, unit.model, unit.ident].filter(Boolean).join(' · ')}
                  </Txt>
                </View>
                <Pill label={status.label} tone={status.tone} icon={status.icon} />
              </Row>
              <Txt face="footnote" tone="muted">
                {unit.lastSeenAt === null
                  ? 'This unit has not reported yet.'
                  : (unit.address ?? 'No address for the last fix.')}
              </Txt>
              {unit.zones.length > 0 ? (
                <Txt face="footnote" tone="muted" numberOfLines={2}>
                  In {unit.zones.map((zone) => zone.name).join(', ')}
                </Txt>
              ) : null}
            </Inset>
            <Inset>
              <Row gap={SPACE.sm}>
                {actions.map((action) => (
                  <Button
                    key={action.label}
                    label={action.label}
                    icon={action.icon}
                    kind="tinted"
                    disabled={action.off}
                    onPress={go(action.href)}
                    style={{ flex: 1 }}
                  />
                ))}
              </Row>
            </Inset>
            {wrong ? (
              <Group>
                <ListRow
                  title={wrong}
                  subtitle={
                    unit.status === 'offline'
                      ? `Last fix ${unit.address ? `at ${unit.address}` : 'without an address'}. Most often the SIM or the camera's power.`
                      : undefined
                  }
                  icon={camera.icon}
                  iconTone={camera.tone}
                  lines={2}
                  chevron={false}
                />
              </Group>
            ) : null}
            <Group title="Driving">
              <ListRow title="For" value={duration(unit.stateMs)} chevron={false} />
              <ListRow title="Speed" value={speed(unit.position.speed, units)} chevron={false} />
              <ListRow
                title="Today"
                value={distance(unit.distanceTodayKm, units)}
                chevron={false}
              />
              <ListRow title="Odometer" value={distance(unit.odometerKm, units)} chevron={false} />
              <ListRow
                title="Engine hours"
                value={`${unit.engineHours.toFixed(1)} h`}
                chevron={false}
              />
              <ListRow title="Last seen" value={since(unit.lastSeenAt)} chevron={false} />
            </Group>
            {!sensors.pending && !sensors.error && (sensors.data?.sensors.length ?? 0) > 0 ? (
              <Group title="Sensors">
                {(sensors.data?.sensors ?? []).map((sensor) => (
                  <SensorReadingRow key={sensor.key} sensor={sensor} units={units} />
                ))}
              </Group>
            ) : null}
            <UnitSensorSources unitId={id} />
            <Group
              title="Sensor history"
              note="Charts over a period and calibration points of this unit's own sensors."
            >
              <ListRow
                title="History and calibration"
                icon="waveform.path.ecg"
                onPress={go(to('sensors', { id }))}
              />
            </Group>
            <Group title="Raw telemetry" note="Messages as sent, with replay and export.">
              <ListRow title="Messages" icon="list.bullet.rectangle" onPress={go(messages)} />
            </Group>
            <Group title="Camera">
              <ListRow
                title={camera.label}
                icon={connected ? 'video.fill' : 'video.slash.fill'}
                iconTone={camera.tone}
                subtitle={
                  connected && reach?.state === 'answered' && reach.rttMs !== null
                    ? `Answers in ${(reach.rttMs / 1000).toFixed(1)} s`
                    : connected && (reach?.state === 'silent' || reach?.state === 'not_connected')
                      ? 'Not answering'
                      : unit.lastActiveAt
                        ? `Last active ${since(unit.lastActiveAt)}`
                        : undefined
                }
                trailing={<Pill label={sd.label} tone={sd.tone} icon={sd.icon} />}
                chevron={false}
              />
              {unit.channels.map((channel, at) => {
                const lost = unit.cameraLostChannels.includes(at + 1);
                return (
                  <ListRow
                    key={channel.name}
                    title={channel.name}
                    value={!channel.on ? 'Off' : lost ? 'Not recording' : 'Recording'}
                    tone={lost ? 'warning' : undefined}
                    chevron={false}
                  />
                );
              })}
              <ListRow
                title="Lens"
                value={unit.cameraObstructed ? 'Obstructed' : 'Clear'}
                chevron={false}
              />
              <ListRow title="Last clip" value={since(unit.cameraLastClipAt)} chevron={false} />
              <ListRow title="This month" value={bytes(unit.dataMonthBytes)} chevron={false} />
            </Group>
            <Group
              title="Recordings"
              note="Read clips already returned by the card, or ask for one still at a channel and second."
            >
              <ListRow
                title="SD card &amp; stills"
                icon="photo.on.rectangle"
                onPress={go(goRecordings(id, dayStamp(0, zone)))}
              />
            </Group>
            <UnitCommandsEntry id={id} />
            <TownsCredit />
          </>
        ) : null}
      </Page>
    </View>
  );
}
