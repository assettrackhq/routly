// A unit's settings: identity and map appearance, trip detection, camera preferences and the
// read-only connection log. Only changed fields travel; a revoked writer keeps every draft visible.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { accessDecision, useAccess } from '@/api/access';
import { useLoad, useSend } from '@/api/hooks';
import type { TripSettings as TripSettingKey, Unit, UnitPatch } from '@/api/schema';
import { feel } from '@/lib/feel';
import { to } from '@/navigation/routes';
import { useUnsavedChanges } from '@/navigation/unsaved';
import { CameraSettings } from '@/settings/CameraSettings';
import { ConnectionSettings } from '@/settings/ConnectionSettings';
import { GeneralSettings } from '@/settings/GeneralSettings';
import {
  applyUnitAnswer,
  type GeneralDraft,
  generalDraft,
  mergeGeneralDraft,
  mergeTripDraft,
  pendingAfterRead,
  settingsDirty,
  TRIP_NUMBER_FIELDS,
  type TripDraft,
  tripDraft,
  tripDraftAfterPatch,
  unitPatchBody,
} from '@/settings/generalDraft';
import { TripSettings } from '@/settings/TripSettings';
import { ask, Busy, Button, Group, Inset, Missing, Page, Refusal } from '@/ui';

const DELETE_CAVEAT =
  'Its events, clips and positions stay on the install, and it can be restored until its retention ends.';

function UnitSettingsForm({
  unit,
  canWrite,
  draftMounted,
  accessError,
  readOnlyNote,
  retryAccess,
  reloadUnit,
}: {
  unit: Unit;
  canWrite: boolean;
  draftMounted: boolean;
  accessError: string | null;
  readOnlyNote: string | null;
  retryAccess: () => void;
  reloadUnit: () => void;
}) {
  const save = useSend('patch', '/v1/vehicles/{id}');
  const remove = useSend('delete', '/v1/vehicles/{id}');
  const [base, setBase] = useState(unit);
  const [general, setGeneral] = useState<GeneralDraft>(() => generalDraft(unit));
  const [trip, setTrip] = useState<TripDraft>(() => tripDraft(unit));
  const [localError, setLocalError] = useState<string | null>(null);
  const writable = useRef(canWrite);
  const sending = useRef(false);
  const erasing = useRef(false);
  // Detached callbacks must see the failure before any detached event can use the draft.
  writable.current = canWrite;
  const baseRef = useRef(base);
  baseRef.current = base;
  const tripRef = useRef(trip);
  tripRef.current = trip;
  // Accepted clears keep their stale baseline unknown until the fresh unit read answers; editing
  // the field does not forget that the baseline is stale.
  const awaiting = useRef(new Set<keyof TripSettingKey>());
  const dirty = settingsDirty(base, general, trip, awaiting.current);
  const seen = useRef(unit);
  const leave = useUnsavedChanges(dirty);

  // A fresh server read fills accepted clears and untouched fields without discarding another
  // dirty draft; only still-blank clears resolve, while explicit post-clear values stay pending.
  useEffect(() => {
    if (unit === seen.current) return;
    seen.current = unit;
    const previous = baseRef.current;
    const pending = new Set(awaiting.current);
    awaiting.current = pendingAfterRead(pending, tripRef.current, unit);
    setBase(unit);
    setGeneral((held) => mergeGeneralDraft(previous, held, unit));
    setTrip((held) => mergeTripDraft(previous, held, unit, pending));
  }, [unit]);

  const submit = async (body: UnitPatch) => {
    if (!writable.current || sending.current) return;
    sending.current = true;
    try {
      const answer = await save.send({ params: { id: base.id }, body });
      if (answer === null) return feel.refused();
      const tripPatch = body.trip ?? {};
      if (tripPatch.detection === null) awaiting.current.add('detection');
      else if (tripPatch.detection !== undefined) awaiting.current.delete('detection');
      for (const { key } of TRIP_NUMBER_FIELDS) {
        if (tripPatch[key] === null) awaiting.current.add(key);
        else if (tripPatch[key] !== undefined) awaiting.current.delete(key);
      }
      const next = applyUnitAnswer(baseRef.current, answer, body);
      setBase(next);
      setGeneral(generalDraft(next));
      setTrip(tripDraftAfterPatch(next, tripPatch, awaiting.current));
      setLocalError(null);
      feel.done();
      reloadUnit();
    } finally {
      sending.current = false;
    }
  };

  const erase = async (name: string) => {
    if (!writable.current || erasing.current || sending.current) return;
    erasing.current = true;
    try {
      const answer = await remove.send({ params: { id: baseRef.current.id } });
      if (answer === null) return feel.refused();
      feel.done();
      // The unit is gone: its unsaved edits must not keep a deleted screen behind a discard prompt.
      leave(() => router.dismissTo(to('fleet')), { discard: true });
      Alert.alert('Unit deleted', `${name} was deleted. ${DELETE_CAVEAT}`);
    } finally {
      erasing.current = false;
    }
  };

  const confirmDelete = () => {
    if (!writable.current || erasing.current || sending.current || remove.busy || save.busy) return;
    const name = baseRef.current.name || baseRef.current.ident;
    ask(
      `Delete ${name}?`,
      [{ label: 'Delete unit', destructive: true }],
      (at) => {
        if (at === 0 && writable.current) void erase(name);
      },
      DELETE_CAVEAT,
    );
  };

  const done = async () => {
    if (!writable.current || sending.current) return;
    const checked = unitPatchBody(base, general, trip, awaiting.current);
    if (checked.error) {
      setLocalError(checked.error);
      return;
    }
    setLocalError(null);
    if (Object.keys(checked.body).length === 0) return;
    if (checked.body.ident !== undefined) {
      ask(
        'Change the device ID?',
        [{ label: 'Change device ID' }],
        (at) => {
          if (at === 0) void submit(checked.body);
        },
        'History stays with this unit when its device ID changes.',
      );
      return;
    }
    await submit(checked.body);
  };

  return (
    <Page>
      <Stack.Screen
        options={{
          headerRight: canWrite
            ? () => (
                <Button
                  label="Save"
                  kind="plain"
                  busy={save.busy}
                  disabled={!dirty || !general.name.trim()}
                  onPress={() => void done()}
                />
              )
            : undefined,
        }}
      />
      <GeneralSettings
        unit={base}
        draft={general}
        onChange={setGeneral}
        canWrite={canWrite}
        draftMounted={draftMounted}
        busy={save.busy}
      />
      <TripSettings
        unit={base}
        draft={trip}
        onChange={setTrip}
        canWrite={canWrite}
        draftMounted={draftMounted}
        busy={save.busy}
      />
      <Refusal inset>
        {localError ?? save.error ?? remove.error ?? accessError ?? readOnlyNote}
      </Refusal>
      {accessError ? (
        <Inset>
          <Button label="Try again" kind="plain" onPress={retryAccess} />
        </Inset>
      ) : null}
      <CameraSettings unit={base} canWrite={canWrite} draftMounted={draftMounted} />
      <ConnectionSettings unit={base} />
      {canWrite ? (
        <Group title="Delete unit" note={DELETE_CAVEAT}>
          <Button label="Delete unit" kind="danger" busy={remove.busy} onPress={confirmDelete} />
        </Group>
      ) : null}
    </Page>
  );
}

function SettingsForm({
  canWrite,
  draftMounted,
  accessError,
  readOnlyNote,
  retryAccess,
}: {
  canWrite: boolean;
  draftMounted: boolean;
  accessError: string | null;
  readOnlyNote: string | null;
  retryAccess: () => void;
}) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const {
    data: unit,
    error,
    loading,
    reload: reloadUnit,
  } = useLoad('/v1/vehicles/{id}', { params: { id } });
  if (loading) return <Busy label="Asking the install for this unit…" />;
  if (!unit) return <Missing>{error ?? 'This unit is not on the install.'}</Missing>;
  return (
    <UnitSettingsForm
      unit={unit}
      canWrite={canWrite}
      draftMounted={draftMounted}
      accessError={accessError}
      readOnlyNote={readOnlyNote}
      retryAccess={retryAccess}
      reloadUnit={reloadUnit}
    />
  );
}

export default function Settings() {
  const access = useAccess();
  const decision = accessDecision(access, 'settings.write');
  const [opened, setOpened] = useState(decision.state === 'ready');
  if (!opened) {
    if (decision.state === 'loading') return <Busy label="Reading your access…" />;
    // A denied action removes editing, not the unit's readable settings and connection data.
    if (decision.state === 'unavailable') {
      return (
        <Page>
          <Refusal inset>{decision.message}</Refusal>
          <Inset>
            <Button label="Try again" kind="plain" onPress={access.reload} />
          </Inset>
        </Page>
      );
    }
    if (decision.state === 'ready') setOpened(true);
  }
  return (
    <SettingsForm
      canWrite={decision.state === 'ready'}
      draftMounted={opened}
      accessError={decision.state === 'unavailable' ? decision.message : null}
      readOnlyNote={decision.state === 'denied' ? decision.message : null}
      retryAccess={access.reload}
    />
  );
}
