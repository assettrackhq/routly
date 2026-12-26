// Groups stay readable when editing is not allowed; each write still checks the live capability.
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import { useLoad, useSend } from '@/api/hooks';
import { go } from '@/flows/go';
import { feel } from '@/lib/feel';
import { to } from '@/navigation/routes';
import { useUnsavedChanges } from '@/navigation/unsaved';
import { Busy, Button, Empty, Group, Inset, ListRow, Page, Refusal, RowField } from '@/ui';

function NewGroup({ canWrite, onAdded }: { canWrite: boolean; onAdded: () => void }) {
  const save = useSend('post', '/v1/unit-groups');
  const [name, setName] = useState('');
  const sending = useRef(false);
  const writable = useRef(canWrite);
  writable.current = canWrite;
  const leave = useUnsavedChanges(Boolean(name.trim()));
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const done = async () => {
    if (!writable.current || sending.current || !name.trim()) return;
    sending.current = true;
    try {
      const answer = await save.send({ body: { name: name.trim() } });
      if (answer === null) return feel.refused();
      feel.done();
      setName('');
      onAdded();
      // Cancelling a form never undoes an accepted write, but cannot navigate the next screen.
      if (mounted.current) {
        leave(() => router.push(to('unitGroup', { id: answer.id })), { discard: true });
      }
    } finally {
      sending.current = false;
    }
  };
  return (
    <Group title="New group">
      <RowField label="Name" value={name} onChangeText={setName} autoCapitalize="words" />
      <Refusal inset>{save.error}</Refusal>
      <Button
        label="Create group"
        busy={save.busy}
        disabled={!name.trim() || save.busy}
        onPress={() => void done()}
      />
    </Group>
  );
}

export function UnitGroups() {
  const read = useLoad('/v1/unit-groups');
  const access = useAccess();
  const decision = accessDecision(access, 'settings.write');
  const [adding, setAdding] = useState(false);
  const canWrite = decision.state === 'ready';
  if (read.loading) return <Busy label="Finding unit groups…" />;
  return (
    <Page>
      {read.error ? <Refusal inset>{readFailure(read.error, read.cause)}</Refusal> : null}
      {decision.state === 'unavailable' ? <Refusal inset>{decision.message}</Refusal> : null}
      {canWrite ? (
        <Inset>
          <Button
            label={adding ? 'Cancel new group' : 'New group'}
            kind="tinted"
            onPress={() => setAdding((held) => !held)}
          />
        </Inset>
      ) : null}
      {adding && canWrite ? <NewGroup canWrite={canWrite} onAdded={read.reload} /> : null}
      <Group title="Groups">
        {(read.data?.groups ?? []).length === 0 && !read.error ? (
          <Empty>No unit groups yet.</Empty>
        ) : (
          (read.data?.groups ?? []).map((group) => (
            <ListRow
              key={group.id}
              title={group.name}
              value={`${group.unitIds.length} ${group.unitIds.length === 1 ? 'unit' : 'units'}`}
              icon="rectangle.3.group"
              onPress={go(to('unitGroup', { id: group.id }))}
            />
          ))
        )}
      </Group>
    </Page>
  );
}
