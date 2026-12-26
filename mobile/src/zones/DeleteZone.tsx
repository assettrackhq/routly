import { useEffect, useRef } from 'react';
import { useSend } from '@/api/hooks';
import { feel } from '@/lib/feel';
import { useBack } from '@/navigation/back';
import { to } from '@/navigation/routes';
import { ask, Button, Refusal } from '@/ui';

export function DeleteZone({ id, canWrite }: { id: string; canWrite: boolean }) {
  const remove = useSend('delete', '/v1/zones/{id}');
  const back = useBack(to('zones'));
  const running = useRef(false);
  const writable = useRef(canWrite);
  writable.current = canWrite;
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const erase = async () => {
    if (!mounted.current || !writable.current || running.current) return;
    running.current = true;
    try {
      const answer = await remove.send({ params: { id } });
      if (answer === null) return feel.refused();
      if (mounted.current) {
        feel.done();
        back();
      }
    } finally {
      running.current = false;
    }
  };
  return (
    <>
      <Button
        label="Delete zone"
        kind="danger"
        busy={remove.busy}
        onPress={() => {
          if (!mounted.current || !writable.current || running.current) return;
          ask(
            'Delete this zone and its visits?',
            [{ label: 'Delete zone', destructive: true }],
            (at) => {
              if (at === 0 && mounted.current && writable.current) void erase();
            },
            'The zone goes, and its recorded visits go with it. Its groups and units stay.',
          );
        }}
      />
      <Refusal inset>{remove.error}</Refusal>
    </>
  );
}
