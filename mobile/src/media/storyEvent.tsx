// Making a server story an event: the contract returns the event it made, or the one the story
// already became when another screen raced this press. Opening that returned id is the only result.
import { router } from 'expo-router';
import { useState } from 'react';
import { useSend } from '@/api/hooks';
import type { MediaItem, MediaRow } from '@/api/schema';
import { useSession } from '@/api/session';
import { useWriteGuard } from '@/api/writeGuard';
import { feel } from '@/lib/feel';
import { to } from '@/navigation/routes';
import { Group, ListRow, Refusal } from '@/ui';
import { mediaFiles } from './retention';

export const storyEventId = (item: MediaItem): string | null =>
  mediaFiles(item).find((file) => file.eventId)?.eventId ?? item.eventId ?? null;

const unavailable = (files: MediaRow[]): string | null => {
  if (files.some((file) => file.status === 'pending'))
    return 'Wait until every file of this story has arrived.';
  if (files.every((file) => file.status === 'gone'))
    return 'This story has no file left to attach to an event.';
  return null;
};

export function StoryEvent({
  id,
  item,
  canRecord,
  onMade,
}: {
  id: string;
  item: MediaItem;
  canRecord: boolean;
  onMade?: () => void;
}) {
  const files = mediaFiles(item);
  const already = storyEventId(item);
  const blocked = unavailable(files);
  const make = useSend('post', '/v1/media/{id}/event');
  const { base, phase } = useSession();
  const { write } = useWriteGuard(canRecord && phase === 'in' && Boolean(base));
  const [note, setNote] = useState<string | null>(null);
  const busy = make.busy;

  const create = async () => {
    if (!canRecord || already || blocked || busy) return;
    if (phase !== 'in' || !base) {
      setNote('Sign in to create an event from this story.');
      feel.refused();
      return;
    }
    setNote(null);
    await write(
      () => make.send({ params: { id } }),
      (answer) => {
        onMade?.();
        router.push(to('event', { id: answer.eventId }));
      },
    );
  };

  if (!canRecord || already) return null;

  return (
    <Group title="Event" note="An event goes to the review board.">
      <ListRow
        title={busy ? 'Creating event…' : 'Create event'}
        subtitle={blocked ?? 'Make this story an event and open it.'}
        icon="exclamationmark.triangle"
        iconTone="warning"
        chevron={false}
        onPress={busy || blocked ? undefined : () => void create()}
      />
      <Refusal>{note ?? make.error}</Refusal>
    </Group>
  );
}
