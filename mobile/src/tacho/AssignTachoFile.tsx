// Assigns an unmatched file to its owner: a vehicle for a VU file, a driver for a driver card
// file. The form offers only the kind the server accepts, and says why when a permission is absent.
import { useEffect, useRef, useState } from 'react';
import { Modal, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { accessDecision, useAccess } from '@/api/access';
import { ApiError } from '@/api/client';
import { readFailure } from '@/api/failure';
import { usePoll } from '@/api/hooks';
import type { TachoAssignBody, TachoFile } from '@/api/schema';
import { useSession } from '@/api/session';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { Busy, Button, Empty, Group, ListRow, Refusal } from '@/ui';
import { DriverPicker, type PickedDriver } from './DriverPicker';
import { assignTachoFile } from './files';
import { CARD_TYPES } from './labels';

const ASSIGN_NEEDS_UPLOAD = 'Assigning a file needs tacho.upload, which your role does not allow.';
const CHOOSE_NEEDS_DRIVERS =
  'Choosing a driver needs drivers.read, which your role does not allow.';
const ONLY_DRIVER_CARD = 'Only a driver card file can be assigned to a driver.';

export function AssignTachoFile({
  file,
  onAssigned,
}: {
  file: TachoFile;
  onAssigned: (updated: TachoFile) => void;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { base, lost } = useSession();
  const access = useAccess();
  const assignAccess = accessDecision(access, 'tacho.upload');
  const driverAccess = accessDecision(access, 'drivers.read');
  const unmatched = !file.vehicle && !file.driver && file.kind === 'vu';
  const [pickingVehicles, setPickingVehicles] = useState(false);
  const [pickingDriver, setPickingDriver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const active = useRef<AbortController | null>(null);
  const vehicles = usePoll('/v1/vehicles', {
    skip: !pickingVehicles || !unmatched,
    dropOnRefusal: true,
  });
  const vehicleList = vehicles.data?.vehicles ?? [];

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      active.current?.abort();
    };
  }, []);

  if (file.vehicle || file.driver) return null;

  const assign = async (body: TachoAssignBody) => {
    if (busy) return;
    const mine = new AbortController();
    active.current = mine;
    setBusy(true);
    setError(null);
    try {
      const updated = await assignTachoFile(base, file.id, body, mine.signal);
      if (!alive.current) return;
      onAssigned(updated);
    } catch (reason) {
      if (!alive.current) return;
      if (reason instanceof ApiError) {
        if (reason.status === 401) {
          lost();
          setError('Your session has ended. Sign in again.');
          return;
        }
        if (reason.status === 403) {
          setError(failureText(reason));
          return;
        }
        if (reason.status === 400) {
          setError(reason.message);
          return;
        }
      }
      setError(failureText(reason));
    } finally {
      if (active.current === mine) active.current = null;
      if (alive.current) setBusy(false);
    }
  };

  const onVehicle = (id: string) => {
    setPickingVehicles(false);
    void assign({ vehicleId: id });
  };

  const onDriver = (driver: PickedDriver | null) => {
    if (driver === null) return;
    void assign({ driverId: driver.id });
  };

  if (assignAccess.state === 'loading') return null;
  if (assignAccess.state !== 'ready') {
    return (
      <ListRow
        title={file.kind === 'vu' ? 'Assign to vehicle' : 'Assign to driver'}
        subtitle={
          assignAccess.state === 'denied'
            ? ASSIGN_NEEDS_UPLOAD
            : assignAccess.state === 'unavailable'
              ? assignAccess.message
              : undefined
        }
        iconTone="warning"
        chevron={false}
      />
    );
  }

  if (busy) return <Busy label="Saying whose this file is…" />;

  return (
    <>
      {file.kind === 'vu' ? (
        <ListRow
          title="Assign to vehicle"
          subtitle="Choose the vehicle this unit file belongs to."
          icon="truck.box.fill"
          iconTone="info"
          onPress={() => setPickingVehicles(true)}
        />
      ) : file.cardType !== 'driver' ? (
        <ListRow
          title="Assign to driver"
          subtitle={`${ONLY_DRIVER_CARD} This one is a ${file.cardType ? CARD_TYPES[file.cardType].toLowerCase() : 'card'} file.`}
          iconTone="warning"
          chevron={false}
        />
      ) : driverAccess.state === 'loading' ? (
        <Busy label="Checking whether this role can choose a driver…" />
      ) : driverAccess.state !== 'ready' ? (
        <ListRow
          title="Assign to driver"
          subtitle={
            driverAccess.state === 'denied'
              ? CHOOSE_NEEDS_DRIVERS
              : driverAccess.state === 'unavailable'
                ? `Choosing a driver needs drivers.read. ${driverAccess.message}`
                : undefined
          }
          iconTone="warning"
          chevron={false}
        />
      ) : (
        <ListRow
          title="Assign to driver"
          subtitle="Choose the driver this card file belongs to."
          icon="person.text.rectangle.fill"
          iconTone="info"
          onPress={() => setPickingDriver(true)}
        />
      )}
      {error ? <Refusal>{error}</Refusal> : null}
      {file.kind === 'vu' ? (
        <Modal
          visible={pickingVehicles}
          transparent
          animationType="slide"
          onRequestClose={() => setPickingVehicles(false)}
        >
          <View style={{ flex: 1, justifyContent: 'flex-end' }}>
            <ScrollView
              style={{
                backgroundColor: c.background,
                borderTopLeftRadius: 24,
                borderTopRightRadius: 24,
                maxHeight: '90%',
              }}
              contentContainerStyle={{
                padding: GUTTER,
                paddingBottom: SPACE.xxl + insets.bottom,
                gap: SPACE.md,
              }}
            >
              <Group title="Vehicle" note="Only a vehicle can be given a VU file.">
                {vehicles.loading ? <Busy label="Asking the install for its vehicles…" /> : null}
                {vehicles.error ? <Refusal>{vehicles.error}</Refusal> : null}
                {vehicleList.map((unit) => (
                  <ListRow
                    key={unit.id}
                    title={unit.name}
                    onPress={() => onVehicle(unit.id)}
                    chevron={false}
                  />
                ))}
                {!vehicles.loading && !vehicles.error && vehicleList.length === 0 ? (
                  <Empty icon="truck.box">No vehicles on this install yet.</Empty>
                ) : null}
              </Group>
              <Button label="Cancel" kind="plain" onPress={() => setPickingVehicles(false)} />
            </ScrollView>
          </View>
        </Modal>
      ) : (
        <DriverPicker
          visible={pickingDriver}
          chosenId={null}
          allowNone={false}
          onClose={() => setPickingDriver(false)}
          onChoose={onDriver}
        />
      )}
    </>
  );
}

function failureText(reason: unknown): string {
  if (reason instanceof ApiError && reason.status === 400) return reason.message;
  return readFailure(reason);
}
