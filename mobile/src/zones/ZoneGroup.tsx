// A zone group's whole name and membership; deleting it never deletes a zone.
import { Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import { useLoad, useSend } from '@/api/hooks';
import type { ZoneGroup as GroupRecord } from '@/api/schema';
import { useWriteGuard } from '@/api/writeGuard';
import { useBack } from '@/navigation/back';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
import { useUnsavedChanges } from '@/navigation/unsaved';
import { ask, Busy, Button, Empty, Group, Inset, ListRow, Page, Refusal, RowField } from '@/ui';

type Draft = Pick<GroupRecord, 'name' | 'zoneIds'>;
const draftOf = (group: GroupRecord): Draft => ({ name: group.name, zoneIds: group.zoneIds });
const same = (left: Draft, right: Draft) =>
  left.name === right.name &&
  left.zoneIds.length === right.zoneIds.length &&
  left.zoneIds.every((id) => right.zoneIds.includes(id));

function GroupEditor({ received, canWrite }: { received: GroupRecord; canWrite: boolean }) {
  const save = useSend('patch', '/v1/zone-groups/{id}');
  const remove = useSend('delete', '/v1/zone-groups/{id}');
  const zones = useLoad('/v1/zones');
  const [original, setOriginal] = useState(received);
  const [draft, setDraft] = useState(draftOf(received));
  const dirty = !same(draft, draftOf(original));
  const leave = useUnsavedChanges(dirty);
  const back = useBack(to('zones'));
  const { running, writable, write } = useWriteGuard(canWrite);
  const seen = useRef(received);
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
    if (!dirty || !draft.name.trim()) return;
    await write(
      () =>
        save.send({
          params: { id: original.id },
          body: { name: draft.name.trim(), zoneIds: draft.zoneIds },
        }),
      (answer) => {
        setOriginal(answer);
        setDraft(draftOf(answer));
      },
    );
  };
  const erase = async () => {
    await write(
      () => remove.send({ params: { id: original.id } }),
      () => leave(back, { discard: true }),
    );
  };
  const confirmDelete = () => {
    if (!writable.current || running.current) return;
    ask(
      'Delete this zone group?',
      [{ label: 'Delete group', destructive: true }],
      (at) => {
        if (at === 0 && writable.current) void erase();
      },
      'Its zones stay. Only this named group is removed.',
    );
  };
  const toggle = (id: string) => {
    if (!writable.current || running.current) return;
    setDraft((held) => ({
      ...held,
      zoneIds: held.zoneIds.includes(id)
        ? held.zoneIds.filter((zoneId) => zoneId !== id)
        : [...held.zoneIds, id],
    }));
  };
  return (
    <Page>
      <Stack.Screen options={{ title: original.name }} />
      <Group>
        {canWrite ? (
          <RowField
            label="Name"
            value={draft.name}
            onChangeText={(name) => {
              if (writable.current && !running.current) setDraft((held) => ({ ...held, name }));
            }}
          />
        ) : (
          <ListRow title="Name" value={original.name} chevron={false} />
        )}
      </Group>
      <Group
        title="Members"
        note={canWrite ? 'Select every zone in this group.' : 'Read-only membership.'}
      >
        {zones.loading ? <Busy label="Finding zones…" /> : null}
        {!zones.loading && zones.data?.zones.length === 0 ? (
          <Empty>No zones on this install.</Empty>
        ) : null}
        {(zones.data?.zones ?? []).map((zone) => (
          <ListRow
            key={zone.id}
            title={zone.name}
            value={draft.zoneIds.includes(zone.id) ? 'Member' : undefined}
            selected={draft.zoneIds.includes(zone.id)}
            onPress={canWrite ? () => toggle(zone.id) : undefined}
            chevron={false}
          />
        ))}
      </Group>
      {zones.error ? <Refusal inset>{readFailure(zones.error, zones.cause)}</Refusal> : null}
      <Refusal inset>{dirty && !draft.name.trim() ? 'Enter a zone group name.' : null}</Refusal>
      <Refusal inset>{save.error}</Refusal>
      <Refusal inset>{remove.error}</Refusal>
      {canWrite ? (
        <Inset gap={8}>
          <Button
            label="Save group"
            busy={save.busy}
            disabled={!dirty || !draft.name.trim()}
            onPress={() => void done()}
          />
          <Button label="Delete group" kind="danger" busy={remove.busy} onPress={confirmDelete} />
          <Button label="Cancel" kind="plain" onPress={() => leave(back)} />
        </Inset>
      ) : null}
    </Page>
  );
}

export function ZoneGroup({ id }: { id: string }) {
  const read = useLoad('/v1/zone-groups');
  const access = useAccess();
  const decision = accessDecision(access, 'zones.write');
  if (read.loading || read.pending) return <Busy label="Finding the zone group…" />;
  const group = read.data?.groups.find((entry) => entry.id === id);
  if (!group)
    return (
      <RecordMissing fallback={to('zones')}>
        {read.error
          ? readFailure(read.error, read.cause)
          : 'This zone group is no longer available.'}
      </RecordMissing>
    );
  return <GroupEditor key={group.id} received={group} canWrite={decision.state === 'ready'} />;
}
