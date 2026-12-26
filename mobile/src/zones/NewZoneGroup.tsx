import { router } from 'expo-router';
import { useState } from 'react';
import { useSend } from '@/api/hooks';
import { useWriteGuard } from '@/api/writeGuard';
import { to } from '@/navigation/routes';
import { useUnsavedChanges } from '@/navigation/unsaved';
import { Button, Group, Page, Refusal, RowField } from '@/ui';
import { ZoneWriteGate } from './AccessGate';

export function NewZoneGroup({
  canWrite,
  onAdded,
  onCancel,
}: {
  canWrite: boolean;
  onAdded: () => void;
  onCancel?: () => void;
}) {
  const save = useSend('post', '/v1/zone-groups');
  const [name, setName] = useState('');
  const { running, writable, write } = useWriteGuard(canWrite);
  const leave = useUnsavedChanges(Boolean(name.trim()));
  const done = async () => {
    if (!name.trim()) return;
    await write(
      () => save.send({ body: { name: name.trim() } }),
      (answer) => {
        setName('');
        onAdded();
        leave(() => router.push(to('zoneGroup', { id: answer.id })), { discard: true });
      },
    );
  };
  return (
    <Group title="New zone group">
      <RowField
        label="Name"
        value={name}
        onChangeText={(value) => {
          if (writable.current && !running.current) setName(value);
        }}
        disabled={!canWrite}
      />
      {!canWrite ? <Refusal inset>This screen needs zones.write.</Refusal> : null}
      <Refusal inset>{save.error}</Refusal>
      {canWrite ? (
        <Button
          label="Create group"
          busy={save.busy}
          disabled={!name.trim()}
          onPress={() => void done()}
        />
      ) : null}
      {onCancel ? (
        <Button label="Cancel new group" kind="plain" onPress={() => leave(onCancel)} />
      ) : null}
    </Group>
  );
}

export default function NewZoneGroupScreen() {
  return (
    <ZoneWriteGate>
      {(canWrite) => (
        <Page>
          <NewZoneGroup canWrite={canWrite} onAdded={() => {}} />
        </Page>
      )}
    </ZoneWriteGate>
  );
}
