import { router } from 'expo-router';
import { useState } from 'react';
import { useSend } from '@/api/hooks';
import { useWriteGuard } from '@/api/writeGuard';
import { to } from '@/navigation/routes';
import { useUnsavedChanges } from '@/navigation/unsaved';
import { Button, Group, Page, Refusal, RowField } from '@/ui';
import { ZoneWriteGate } from './AccessGate';

export function NewZoneGroup({ canWrite, onAdded }: { canWrite: boolean; onAdded: () => void }) {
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
  if (!canWrite) return <Refusal inset>This screen needs zones.write.</Refusal>;
  return (
    <Group title="New zone group">
      <RowField
        label="Name"
        value={name}
        onChangeText={(value) => {
          if (writable.current && !running.current) setName(value);
        }}
      />
      <Refusal inset>{save.error}</Refusal>
      <Button
        label="Create group"
        busy={save.busy}
        disabled={!name.trim()}
        onPress={() => void done()}
      />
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
