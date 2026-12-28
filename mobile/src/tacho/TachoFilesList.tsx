// Tachograph files kept by the install, newest received first, with kind, matched, vehicle and
// driver filters that survive a row and its detail popping back onto the same stack entry.
import { Stack } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { accessDecision, useAccess } from '@/api/access';
import { ApiError } from '@/api/client';
import { usePoll } from '@/api/hooks';
import type { TachoFile } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { TACHO_COMPLETENESS, TACHO_KIND, TACHO_SIGNATURE } from '@/domain/meta';
import { go } from '@/flows/go';
import { bytes } from '@/lib/format';
import { usePaged, usePaging } from '@/lib/pages';
import { to } from '@/navigation/routes';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { ask, Busy, Chips, Empty, Group, ListRow, Pill, Refusal, RowDivider } from '@/ui';
import { DriverPicker, type PickedDriver } from './DriverPicker';
import {
  fileTitle,
  identityText,
  KIND_FILTERS,
  MATCHED_FILTERS,
  ownerText,
  periodText,
} from './labels';
import { TachoUpload } from './TachoUpload';

function FileRow({ file, zone }: { file: TachoFile; zone: string }) {
  const completeness = TACHO_COMPLETENESS[file.completeness];
  const signature = TACHO_SIGNATURE[file.signature];
  const unmatched = !file.vehicle && !file.driver;
  const notes = [
    unmatched ? 'Unmatched · waiting for an owner' : ownerText(file),
    identityText(file),
    periodText(file, zone),
    bytes(file.size),
  ];
  return (
    <ListRow
      title={fileTitle(file)}
      subtitle={notes.join(' · ')}
      subtitleTone={
        file.completeness === 'damaged' || file.signature === 'invalid' ? 'warning' : undefined
      }
      icon={TACHO_KIND[file.kind].icon}
      iconTone={completeness.tone}
      trailing={
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Pill label={completeness.label} tone={completeness.tone} />
          <Pill label={signature.label} tone={signature.tone} />
        </View>
      }
      onPress={go(to('tachoFile', { id: file.id }))}
    />
  );
}

export function TachoFilesList() {
  const { c } = useTheme();
  const { organizationTimezone } = useSession();
  const [kind, setKind] = useState<TachoFile['kind'] | null>(null);
  const [matched, setMatched] = useState<'true' | 'false' | null>(null);
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [driver, setDriver] = useState<PickedDriver | null>(null);
  const [pickingDriver, setPickingDriver] = useState(false);
  const access = useAccess();
  const canPickDrivers = accessDecision(access, 'drivers.read').state === 'ready';
  const uploadAccess = accessDecision(access, 'tacho.upload');
  const vehicles = usePoll('/v1/vehicles', { dropOnRefusal: true });
  const vehicleList = vehicles.data?.vehicles ?? [];
  const driverId = driver?.id ?? null;
  const filterKey = `${kind ?? ''}|${matched ?? ''}|${vehicleId ?? ''}|${driverId ?? ''}`;
  const paging = usePaging(filterKey);
  const load = usePoll('/v1/tacho/files', {
    query: {
      kind: kind ?? undefined,
      matched: matched ?? undefined,
      vehicleId: vehicleId ?? undefined,
      driverId: driverId ?? undefined,
      page: String(paging.page),
      pageSize: String(LIMITS.pageSize),
    },
    resetOnKeyChange: true,
    dropOnRefusal: true,
  });
  const { rows, more, pulling, pull, next, reload } = usePaged(
    paging,
    load,
    (answer) => answer.files,
    (file) => file.id,
  );
  const filtered = kind !== null || matched !== null || vehicleId !== null || driverId !== null;

  const pickVehicle = () => {
    const picks = [{ label: 'Any vehicle' }, ...vehicleList.map((unit) => ({ label: unit.name }))];
    ask('Vehicle', picks, (at) => {
      if (at === null) return;
      setVehicleId(at === 0 ? null : (vehicleList[at - 1]?.id ?? null));
    });
  };

  const pickDriver = () => setPickingDriver(true);

  const refused = load.cause instanceof ApiError && load.cause.status === 403;
  const vehicleName = vehicleList.find((unit) => unit.id === vehicleId)?.name ?? 'Any vehicle';
  const driverName = refused ? 'Any driver' : (driver?.name ?? 'Any driver');

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: 'Tachograph files' }} />
      {load.error ? (
        <View style={{ padding: GUTTER }}>
          <Refusal>{load.error}</Refusal>
        </View>
      ) : null}
      {load.loading && rows.length === 0 ? (
        <Busy label="Asking the install which tachograph files it keeps…" />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(file) => file.id}
          ItemSeparatorComponent={RowDivider}
          refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} />}
          contentInsetAdjustmentBehavior="automatic"
          ListHeaderComponent={
            <View style={{ gap: SPACE.md, paddingVertical: SPACE.md }}>
              {uploadAccess.state === 'ready' ? (
                <TachoUpload
                  onReload={reload}
                  onOpen={(file) => go(to('tachoFile', { id: file.id }))()}
                />
              ) : null}
              <Chips choices={KIND_FILTERS} chosen={kind} onChoose={setKind} label="Kind" />
              <Chips
                choices={MATCHED_FILTERS}
                chosen={matched}
                onChoose={setMatched}
                label="Owner"
              />
              <Group title="Narrow by">
                <ListRow title="Vehicle" value={vehicleName} onPress={pickVehicle} />
                {canPickDrivers ? (
                  <ListRow title="Driver" value={driverName} onPress={pickDriver} />
                ) : null}
              </Group>
            </View>
          }
          ListEmptyComponent={
            load.error ? undefined : (
              <Empty icon={filtered ? 'line.3.horizontal.decrease.circle' : 'doc.text'}>
                {filtered ? 'No tachograph files match these filters.' : 'No tachograph files yet.'}
              </Empty>
            )
          }
          ListFooterComponent={
            more ? <Busy label="More tachograph files…" /> : <View style={{ height: SPACE.xxl }} />
          }
          onEndReachedThreshold={0.5}
          onEndReached={next}
          renderItem={({ item }) => (
            <View style={{ backgroundColor: c.card }}>
              <FileRow file={item} zone={organizationTimezone} />
            </View>
          )}
        />
      )}
      {canPickDrivers ? (
        <DriverPicker
          visible={pickingDriver}
          chosenId={driverId}
          onClose={() => setPickingDriver(false)}
          onChoose={setDriver}
        />
      ) : null}
    </View>
  );
}
