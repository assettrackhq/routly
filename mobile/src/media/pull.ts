// Asking a camera's SD card for a stretch of video. The card answers when the camera is next
// online unless it is asked for now; the request then shows its progress under Videos › Pulled.
import { useCallback, useEffect, useState } from 'react';
import { usePoll, useSend } from '@/api/hooks';
import { LIMITS } from '@/config/limits';
import { feel } from '@/lib/feel';
import { firstPullMedia, pullRequestQuery } from './pulls';

/** What a screen says once an ask has gone through, after its own words about what was asked. */
export const PULL_LANDS = 'The clip lands under Videos › Pulled.';

export interface PullAsk {
  vehicleId: string;
  channels: number[];
  from: string;
  to: string;
  now?: boolean;
}

export function usePullClip() {
  const made = useSend('post', '/v1/sd/requests');
  // Whether the latest ask went through: a refusal after a success puts it back to false.
  const [asked, setAsked] = useState(false);
  // A fresh 201 is queued with no files: the stored media id only appears when the queue row is
  // read again, so the row watches the request the install created for a bounded time.
  const [watching, setWatching] = useState<{ id: string; vehicleId: string } | null>(null);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    if (!watching) return;
    setExpired(false);
    const timer = setTimeout(() => setExpired(true), LIMITS.clipWatchMs);
    return () => clearTimeout(timer);
  }, [watching]);

  const pull = useCallback(
    async ({ vehicleId, channels, from, to, now = false }: PullAsk) => {
      const request = await made.send({
        body: { vehicleId, channels, from, to, mode: now ? 'now' : 'when_online' },
      });
      if (request) feel.done();
      else feel.refused();
      setAsked(request !== null);
      if (request) setWatching({ id: request.id, vehicleId: request.vehicleId });
      return request;
    },
    [made.send],
  );

  const queue = usePoll('/v1/sd/requests', {
    query: pullRequestQuery(watching ? { units: [watching.vehicleId] } : {}, 1, LIMITS.pageSize),
    skip: !watching || expired,
    every: (held) => {
      const mine = held?.requests.find((one) => one.id === watching?.id);
      // A finished or failed pull has nothing more to add. A camera that never dials in stops at
      // the bound, and the pull stays readable under Videos › Pulled.
      return mine &&
        mine.status !== 'queued' &&
        mine.status !== 'waiting' &&
        mine.status !== 'running'
        ? undefined
        : LIMITS.pollMs;
    },
  });
  const found = watching ? queue.data?.requests.find((one) => one.id === watching.id) : undefined;
  return {
    pull,
    asked,
    busy: made.busy,
    error: made.error,
    media: found ? firstPullMedia(found) : null,
  };
}
