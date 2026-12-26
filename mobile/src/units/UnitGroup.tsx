// A group's name and whole membership are edited together; its units are never deleted with it.
import { Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import type { Load } from '@/api/hooks';
import { useLoad, useSend } from '@/api/hooks';
import type { UnitGroup as GroupRecord, Units } from '@/api/schema';
import { feel } from '@/lib/feel';
import { useBack } from '@/navigation/back';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
import { useUnsavedChanges } from '@/navigation/unsaved';
import {
  ask,
  Busy,
  Button,
  Empty,
  Group,
  Inset,
  ListRow,
  Page,
  Refusal,
  RowField,
  Search,
} from '@/ui';
import { groupPatch, sameMembers, unitMatches } from './groupDraft';

type Draft = { name: string; unitIds: string[] };
const draftOf = (group: GroupRecord): Draft => ({ name: group.name, unitIds: group.unitIds });

function GroupEditor({
  group: received,
  units,
  canWrite,
}: {
  group: GroupRecord;
  units: Load<Units>;
  canWrite: boolean;
}) {
  const save = useSend('patch', '/v1/unit-groups/{id}');
  const remove = useSend('delete', '/v1/unit-groups/{id}');
  const [original, setOriginal] = useState(received);
  const [draft, setDraft] = useState({ name: received.name, unitIds: received.unitIds });
  const [search, setSearch] = useState('');
  const running = useRef(false);
  const writable = useRef(canWrite);
  writable.current = canWrite;
  const seen = useRef(received);
  const checked = groupPatch(original, draft);
  const dirty = !sameMembers(draft.unitIds, original.unitIds) || draft.name !== original.name;
  const leave = useUnsavedChanges(dirty);
  const back = useBack(to('unitGroups'));
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  // Saving is a local transition, not a new poll answer. Adopt only a genuinely new response: the
  // list still holds the pre-save record when a save's first clean render runs.
  useEffect(() => {
    if (dirty) {
      seen.current = received;
      return;
    }
    if (seen.current === received) return;
    seen.current = received;
    setOriginal(received);
    setDraft(draftOf(received));
  }, [received, dirty]);

  const done = async () => {
    if (!writable.current || running.current || !checked.patch || checked.error) return;
    running.current = true;
    try {
      const answer = await save.send({ params: { id: original.id }, body: checked.patch });
      if (answer === null) return feel.refused();
      feel.done();
      setOriginal(answer);
      setDraft(draftOf(answer));
    } finally {
      running.current = false;
    }
  };
  const erase = async () => {
    if (!writable.current || running.current) return;
    running.current = true;
    try {
      const answer = await remove.send({ params: { id: original.id } });
      if (answer === null) return feel.refused();
      if (!mounted.current) return;
      feel.done();
      // The record is gone: no unsaved-change prompt may keep the user editing a deleted group.
      leave(back, { discard: true });
    } finally {
      running.current = false;
    }
  };
  const confirmDelete = () => {
    if (!writable.current || running.current) return;
    ask(
      'Delete this unit group?',
      [{ label: 'Delete group', destructive: true }],
      (at) => {
        if (at === 0 && writable.current) void erase();
      },
      'Its units stay. Reports and zones that use this group will no longer narrow by it.',
    );
  };
  const toggle = (id: string) => {
    if (!writable.current || running.current) return;
    setDraft((held) => ({
      ...held,
      unitIds: held.unitIds.includes(id)
        ? held.unitIds.filter((unitId) => unitId !== id)
        : [...held.unitIds, id],
    }));
  };

  const fleetReady = !units.loading && units.data !== null && !units.error && !units.pending;
  const fleet = fleetReady
    ? (units.data?.vehicles ?? []).filter((unit) => unitMatches(unit, search))
    : [];
  const missing = fleetReady
    ? draft.unitIds.filter((id) => !units.data?.vehicles.some((unit) => unit.id === id))
    : [];
  return (
    <Page>
      <Stack.Screen options={{ title: original.name }} />
      <Group>
        <RowField
          label="Name"
          value={draft.name}
          onChangeText={(name) => {
            if (writable.current && !running.current) setDraft((held) => ({ ...held, name }));
          }}
          autoCapitalize="words"
        />
      </Group>
      <Inset>
        <Search value={search} onChangeText={setSearch} placeholder="Search unit members" />
      </Inset>
      <Group
        title="Members"
        note={canWrite ? 'Select every unit in this group.' : 'Read-only membership.'}
      >
        {units.loading ? <Busy label="Finding units…" /> : null}
        {fleetReady && fleet.length + missing.length === 0 ? (
          <Empty>{search ? 'No units match this search.' : 'No units on this install.'}</Empty>
        ) : null}
        {missing.map((id) => (
          <ListRow
            key={id}
            title="Unit not in the fleet list"
            subtitle={id}
            value="Member"
            onPress={canWrite && !save.busy && !remove.busy ? () => toggle(id) : undefined}
            chevron={false}
          />
        ))}
        {fleet.map((unit) => (
          <ListRow
            key={unit.id}
            title={unit.name}
            subtitle={`${unit.ident}${unit.plate ? ` · ${unit.plate}` : ''}`}
            value={draft.unitIds.includes(unit.id) ? 'Member' : undefined}
            selected={draft.unitIds.includes(unit.id)}
            onPress={canWrite && !save.busy && !remove.busy ? () => toggle(unit.id) : undefined}
            chevron={false}
          />
        ))}
      </Group>
      {units.error ? <Refusal inset>{readFailure(units.error, units.cause)}</Refusal> : null}
      <Refusal inset>{checked.error ?? save.error}</Refusal>
      <Refusal inset>{remove.error}</Refusal>
      {canWrite ? (
        <Inset gap={8}>
          <Button
            label="Save group"
            busy={save.busy}
            disabled={!checked.patch || Boolean(checked.error)}
            onPress={() => void done()}
          />
          <Button label="Delete group" kind="danger" busy={remove.busy} onPress={confirmDelete} />
          <Button label="Cancel" kind="plain" onPress={() => leave(back)} />
        </Inset>
      ) : null}
    </Page>
  );
}

export function UnitGroup({ id }: { id: string }) {
  const read = useLoad('/v1/unit-groups');
  const units = useLoad('/v1/vehicles');
  const access = useAccess();
  const decision = accessDecision(access, 'settings.write');
  if (read.loading || read.pending) return <Busy label="Finding the unit group…" />;
  const group = read.data?.groups.find((entry) => entry.id === id);
  if (!group) {
    return (
      <RecordMissing fallback={to('unitGroups')}>
        {read.error
          ? readFailure(read.error, read.cause)
          : 'This unit group is no longer available.'}
      </RecordMissing>
    );
  }
  return (
    <GroupEditor key={group.id} group={group} units={units} canWrite={decision.state === 'ready'} />
  );
}
