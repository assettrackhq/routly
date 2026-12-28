// Export tachograph evidence: a period of calendar days and an optional vehicle or driver, then
// the originals as one zip handed to the system sheet. The screen explains MISSING.txt before the
// export and every refusal or cancelled download leaves no file and says why.
import { Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { ApiError } from '@/api/client';
import { readFailure } from '@/api/failure';
import { useLoad } from '@/api/hooks';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { bytes } from '@/lib/format';
import { GUTTER } from '@/theme';
import { ask, Button, Group, Inset, ListRow, Page, Refusal, Segments, Txt, unitTitle } from '@/ui';
import { DriverPicker, type PickedDriver } from './DriverPicker';
import { exportTacho, MISSING_NOTE, type TachoExportPhase, tachoExportFailure } from './export';
import {
  COMPLIANCE_PERIODS,
  calendarDay,
  complianceWindow,
  DEFAULT_COMPLIANCE_PERIOD,
} from './labels';

const PERIOD_CHOICES = COMPLIANCE_PERIODS;
const DEFAULT_PERIOD = DEFAULT_COMPLIANCE_PERIOD;

export function TachoExport() {
  const { base, lost, organizationTimezone } = useSession();
  const access = useAccess();
  const decision = accessDecision(access, 'tacho.export');
  const vehicles = useLoad('/v1/vehicles');
  const fleet = vehicles.data?.vehicles ?? [];
  const [period, setPeriod] = useState(DEFAULT_PERIOD);
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [driver, setDriver] = useState<PickedDriver | null>(null);
  const [pickingDriver, setPickingDriver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<TachoExportPhase | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exported, setExported] = useState<string | null>(null);
  const active = useRef<AbortController | null>(null);
  const phaseRef = useRef<TachoExportPhase | null>(null);
  const zone = organizationTimezone;
  const range = complianceWindow(period, zone);
  const canExport = decision.state === 'ready';
  const canPickDrivers = accessDecision(access, 'drivers.read').state === 'ready';
  const pickedVehicle = fleet.find((unit) => unit.id === vehicleId);
  // A selected vehicle that left the fleet is shown and sent as no vehicle at all.
  const selectedVehicleId = pickedVehicle?.id ?? null;
  const chosenVehicle = pickedVehicle ? unitTitle(pickedVehicle) : 'Any vehicle';
  const chosenDriver = driver?.name ?? 'Any driver';

  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );

  const pickVehicle = () => {
    const picks = [{ label: 'Any vehicle' }, ...fleet.map((unit) => ({ label: unitTitle(unit) }))];
    ask('Vehicle', picks, (at) => {
      if (at === null) return;
      const picked = at === 0 ? null : (fleet[at - 1]?.id ?? null);
      setVehicleId(picked);
      // The server ORs vehicle and driver scope, so the two selections stay exclusive.
      if (picked !== null) setDriver(null);
    });
  };

  const pickDriver = (picked: PickedDriver | null) => {
    setDriver(picked);
    if (picked !== null) setVehicleId(null);
  };

  const start = async () => {
    active.current?.abort();
    const mine = new AbortController();
    active.current = mine;
    setBusy(true);
    setProgress(null);
    setError(null);
    setExported(null);
    phaseRef.current = 'download';
    setPhase('download');
    try {
      const file = await exportTacho(
        base,
        {
          from: range.from,
          to: range.to,
          vehicleId: selectedVehicleId ?? undefined,
          driverId: driver?.id ?? undefined,
        },
        {
          signal: mine.signal,
          progress: (received) => {
            if (!mine.signal.aborted) setProgress(received);
          },
          onPhase: (next) => {
            phaseRef.current = next;
            setPhase(next);
          },
        },
      );
      if (mine.signal.aborted) return;
      setExported(file.filename);
      feel.done();
    } catch (reason) {
      if (mine.signal.aborted) return;
      if (reason instanceof ApiError && reason.status === 401) lost();
      setError(tachoExportFailure(reason));
      feel.refused();
    } finally {
      if (active.current === mine) {
        active.current = null;
        phaseRef.current = null;
        setPhase(null);
        setBusy(false);
        setProgress(null);
      }
    }
  };

  const cancel = () => {
    // An abort cannot stop an in-flight system sheet, so cancel applies to the download only.
    if (phaseRef.current !== 'download') return;
    active.current?.abort();
    active.current = null;
    phaseRef.current = null;
    setPhase(null);
    setBusy(false);
    setProgress(null);
    setExported(null);
    setError(tachoExportFailure(new ApiError(0, 'The request was cancelled.', true)));
    feel.refused();
  };

  return (
    <Page>
      <Stack.Screen options={{ title: 'Export tachograph evidence' }} />
      {!canExport && decision.message ? <Refusal inset>{decision.message}</Refusal> : null}
      {vehicles.error ? (
        <Refusal inset>{readFailure(vehicles.error, vehicles.cause)}</Refusal>
      ) : null}
      <Group
        title="Period"
        note="Both days are local calendar days and both are included. It covers originals whose days overlap the period."
      >
        <ListRow
          title="From"
          value={calendarDay(range.from, zone)}
          subtitle={range.from}
          chevron={false}
        />
        <ListRow
          title="To"
          value={calendarDay(range.to, zone)}
          subtitle={range.to}
          chevron={false}
        />
      </Group>
      <Inset>
        <Segments
          choices={PERIOD_CHOICES}
          chosen={period}
          label="Export period"
          onChoose={setPeriod}
        />
      </Inset>
      <Group
        title="Scope"
        note="Pick one vehicle or one driver, or leave both empty to export every tracked vehicle unit and driver."
      >
        <ListRow title="Vehicle" value={chosenVehicle} onPress={pickVehicle} />
        {canPickDrivers ? (
          <ListRow title="Driver" value={chosenDriver} onPress={() => setPickingDriver(true)} />
        ) : null}
      </Group>
      <Group title="What the zip holds" note={MISSING_NOTE}>
        <ListRow
          title="Original files only"
          subtitle="Unchanged originals, named as tachograph software reads them"
          icon="doc.zipper"
          chevron={false}
        />
      </Group>
      {canExport ? (
        <Inset gap={8}>
          <Button
            label="Export zip"
            icon="arrow.down.circle"
            busy={busy}
            onPress={() => void start()}
          />
          {busy && phase !== 'handoff' ? (
            <Button label="Cancel export" kind="plain" onPress={cancel} />
          ) : null}
          {busy && phase === 'handoff' ? (
            <Txt face="footnote" tone="muted" style={{ paddingHorizontal: GUTTER }}>
              Opening the system sheet. The zip is ready and can no longer be cancelled.
            </Txt>
          ) : null}
          {busy && phase === 'download' && progress !== null ? (
            <Txt face="footnote" tone="muted" style={{ paddingHorizontal: GUTTER }} tabular>
              {`Downloading ${bytes(progress)}…`}
            </Txt>
          ) : null}
          {exported ? (
            <Txt face="footnote" tone="muted" style={{ paddingHorizontal: GUTTER }}>
              {`Handed ${exported} to the system sheet`}
            </Txt>
          ) : null}
        </Inset>
      ) : null}
      <Refusal inset>{error}</Refusal>
      {canPickDrivers ? (
        <DriverPicker
          visible={pickingDriver}
          chosenId={driver?.id ?? null}
          onClose={() => setPickingDriver(false)}
          onChoose={pickDriver}
        />
      ) : null}
    </Page>
  );
}
