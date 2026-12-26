// A complete, replacing body: the name is edited without dropping any untouched part or hole.
import { Stack } from 'expo-router';
import { useState } from 'react';
import { readFailure } from '@/api/failure';
import { useLoad, useSend } from '@/api/hooks';
import type { Zone } from '@/api/schema';
import { useWriteGuard } from '@/api/writeGuard';
import { ZoneDraftMap } from '@/map';
import { useBack } from '@/navigation/back';
import { to } from '@/navigation/routes';
import { useUnsavedChanges } from '@/navigation/unsaved';
import { Button, Field, Group, Inset, Page, Refusal, RowField, Segments, Txt } from '@/ui';
import {
  chooseKind,
  newZoneDraft,
  sameZoneDraft,
  type ZoneDraft,
  zoneBody,
  zoneDraft,
} from './draft';
import { MembershipPicker } from './Memberships';

export function SavedZoneNote({ zone }: { zone: Zone }) {
  return (
    <Group title="Saved zone">
      <Txt face="callout" tone="success">
        Saved. Visits are being recomputed; history is not complete yet.
      </Txt>
      <RowField label="Inside now" value={`${zone.unitsInside}`} onChangeText={() => {}} disabled />
      <RowField label="Updated" value={zone.updatedAt} onChangeText={() => {}} disabled />
    </Group>
  );
}

export function ZoneEditor({
  original,
  canWrite,
  onSaved,
}: {
  original: Zone | null;
  canWrite: boolean;
  onSaved?: (zone: Zone) => void;
}) {
  const initial = original ? zoneDraft(original) : newZoneDraft();
  const create = useSend('post', '/v1/zones');
  const replace = useSend('put', '/v1/zones/{id}');
  const [base, setBase] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [saved, setSaved] = useState<Zone | null>(null);
  const dirty = !sameZoneDraft(base, draft);
  const checked = zoneBody(draft);
  const active = original ? replace : create;
  const { running, writable, write } = useWriteGuard(canWrite);
  const leave = useUnsavedChanges(dirty);
  const back = useBack(to('zones'));

  const change = (part: Partial<ZoneDraft>) => {
    if (!writable.current || running.current) return;
    setSaved(null);
    setDraft((held) => ({ ...held, ...part }));
  };
  const toggle = (key: 'unitGroups' | 'zoneGroups', id: string) => {
    const values = draft[key];
    change({
      [key]: values.includes(id) ? values.filter((value) => value !== id) : [...values, id],
    });
  };
  const done = async () => {
    if (!checked.body || (original && !dirty)) return;
    const body = checked.body;
    await write(
      () =>
        original ? replace.send({ params: { id: original.id }, body }) : create.send({ body }),
      (answer) => {
        const accepted = zoneDraft(answer);
        setBase(accepted);
        setDraft(accepted);
        setSaved(answer);
        onSaved?.(answer);
      },
    );
  };
  const groups = useZoneMemberships();

  return (
    <Page>
      <Stack.Screen options={{ title: original ? `Edit ${original.name}` : 'New zone' }} />
      {saved ? <SavedZoneNote zone={saved} /> : null}
      <Group>
        <RowField
          label="Name"
          value={draft.name}
          onChangeText={(name) => change({ name })}
          autoCapitalize="words"
        />
        <RowField
          label="Colour"
          value={draft.colour}
          onChangeText={(colour) => change({ colour })}
          accessibilityLabel="Colour #rrggbb"
        />
      </Group>
      <Inset gap={12}>
        <Segments
          label="Zone shape"
          choices={[
            { value: 'circle', label: 'Circle' },
            { value: 'line', label: 'Line' },
            { value: 'polygon', label: 'Polygon' },
          ]}
          chosen={draft.kind}
          onChoose={(kind) => {
            if (!writable.current || running.current) return;
            setSaved(null);
            setDraft((held) => chooseKind(held, kind));
          }}
        />
        <Txt face="subhead" tone="muted">
          Tap the map to place a point. Tap a point, then its new place, to move it. Or edit the
          same coordinates below.
        </Txt>
      </Inset>
      <ZoneDraftMap
        draft={draft}
        onChange={(next) => {
          if (!writable.current || running.current) return;
          setSaved(null);
          setDraft(next);
        }}
        canWrite={canWrite}
      />
      <Inset gap={12}>
        <ZoneCoordinates draft={draft} onChange={change} />
      </Inset>
      <Group title="Description">
        <RowField
          value={draft.description}
          onChangeText={(description) => change({ description })}
          placeholder="Optional"
          accessibilityLabel="Description"
        />
      </Group>
      {groups.units.loading || groups.zones.loading ? (
        <Txt face="subhead" tone="muted">
          Loading groups…
        </Txt>
      ) : null}
      {groups.units.error ? (
        <Refusal inset>{readFailure(groups.units.error, groups.units.cause)}</Refusal>
      ) : null}
      {groups.zones.error ? (
        <Refusal inset>{readFailure(groups.zones.error, groups.zones.cause)}</Refusal>
      ) : null}
      <MembershipPicker
        title="Unit groups"
        groups={groups.units.data?.groups ?? []}
        selected={draft.unitGroups}
        onToggle={(id) => toggle('unitGroups', id)}
        canWrite={canWrite}
      />
      <MembershipPicker
        title="Zone groups"
        groups={groups.zones.data?.groups ?? []}
        selected={draft.zoneGroups}
        onToggle={(id) => toggle('zoneGroups', id)}
        canWrite={canWrite}
      />
      <Refusal inset>{checked.error}</Refusal>
      <Refusal inset>{active.error}</Refusal>
      {canWrite ? (
        <Inset gap={8}>
          <Button
            label={original ? 'Save zone' : 'Create zone'}
            busy={active.busy}
            disabled={!checked.body || (original !== null && !dirty)}
            onPress={() => void done()}
          />
          <Button label="Cancel" kind="plain" onPress={() => leave(back)} />
        </Inset>
      ) : null}
    </Page>
  );
}

function ZoneCoordinates({
  draft,
  onChange,
}: {
  draft: ZoneDraft;
  onChange: (part: Partial<ZoneDraft>) => void;
}) {
  return (
    <>
      {draft.kind === 'circle' ? (
        <RowField
          label="Radius (m)"
          value={draft.radiusM}
          onChangeText={(radiusM) => onChange({ radiusM })}
        />
      ) : null}
      {draft.kind === 'line' ? (
        <RowField
          label="Width (m)"
          value={draft.widthM}
          onChangeText={(widthM) => onChange({ widthM })}
        />
      ) : null}
      <Field
        label="Typed coordinates"
        value={draft.coordinates}
        onChangeText={(coordinates) => onChange({ coordinates })}
        multiline
      />
      <Txt face="footnote" tone="muted">
        {draft.kind === 'polygon'
          ? 'One latitude, longitude per row. Start a new area with “part”; holes follow “hole”. Rings close on save.'
          : 'One latitude, longitude per row. Latitude is -90…90 and longitude -180…180.'}
      </Txt>
    </>
  );
}

function useZoneMemberships() {
  return { units: useLoad('/v1/unit-groups'), zones: useLoad('/v1/zone-groups') };
}
