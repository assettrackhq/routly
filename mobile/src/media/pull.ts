// Asking a camera's SD card for a stretch of video. The card answers when the camera is next
// online unless it is asked for now; the request then shows its progress under Videos › Pulled.
import { useCallback, useEffect, useState } from 'react';
import { ApiError, call } from '@/api/client';
import { useSend, useWatching } from '@/api/hooks';
import type { SdRequest } from '@/api/schema';
import { useSession } from '@/api/session';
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

const stillMoving = (status: SdRequest['status']): boolean =>
  status === 'queued' || status === 'waiting' || status === 'running';

/// One ask's watch. The deadline and the settled flag belong to the request, not to the focus
/// effect run: toggling the app or leaving the row must not revive an expired watch.
interface Watch {
  id: string;
  vehicleId: string;
  until: number;
  settled: boolean;
}

export function usePullClip() {
  const made = useSend('post', '/v1/sd/requests');
  const { base, lost } = useSession();
  const focused = useWatching();
  // Whether the latest ask went through: a refusal after a success puts it back to false.
  const [asked, setAsked] = useState(false);
  // A fresh 201 is queued with no files: the stored media id only appears when the queue row is
  // read again, so the row watches the request the install created for a bounded time.
  const [watching, setWatching] = useState<Watch | null>(null);
  const [found, setFound] = useState<SdRequest | null>(null);

  useEffect(() => {
    if (!watching || !focused || !base || watching.settled || Date.now() >= watching.until) return;
    const abort = new AbortController();
    const deadline = watching.until;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    // A page walk can outlast the deadline, so expiry cuts the outstanding read off instead of
    // waiting for the round to notice.
    const expiry = setTimeout(
      () => {
        stopped = true;
        abort.abort();
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      },
      Math.max(0, deadline - Date.now()),
    );
    const expired = () => stopped || abort.signal.aborted || Date.now() >= deadline;

    const round = async () => {
      if (expired()) return;
      try {
        // The install lists newest first and an older unfinished request can be reused for a
        // new ask, so the watched id can sit past page one: walk the budgeted pages until it is
        // found, or until a short page or the reported total says the list has ended.
        for (let page = 1; page <= LIMITS.clipWatchPages; page += 1) {
          if (expired()) return;
          const answer = await call(base, 'get', '/v1/sd/requests', {
            query: pullRequestQuery({ units: [watching.vehicleId] }, page, LIMITS.pageSize),
            signal: abort.signal,
          });
          if (expired()) return;
          const mine = answer.requests.find((one) => one.id === watching.id);
          if (mine) {
            setFound(mine);
            // A settled pull or one that already carries a file has nothing more to add.
            if (!stillMoving(mine.status) || firstPullMedia(mine) !== null) {
              stopped = true;
              clearTimeout(expiry);
              if (timer) clearTimeout(timer);
              setWatching((was) =>
                was && was.id === watching.id ? { ...was, settled: true } : was,
              );
              return;
            }
            break;
          }
          // The install may cap the requested page size; its effective size decides both whether
          // this page was short and whether the page covers the reported total.
          const size = answer.pageSize > 0 ? answer.pageSize : LIMITS.pageSize;
          if (answer.requests.length < size) break;
          if (page * size >= answer.total) break;
        }
      } catch (reason) {
        if (stopped || abort.signal.aborted) return;
        if (reason instanceof ApiError && reason.status === 401) lost();
      }
      if (expired()) return;
      timer = setTimeout(() => void round(), LIMITS.pollMs);
    };
    void round();
    return () => {
      stopped = true;
      abort.abort();
      clearTimeout(expiry);
      if (timer) clearTimeout(timer);
    };
  }, [watching, focused, base, lost]);

  const pull = useCallback(
    async ({ vehicleId, channels, from, to, now = false }: PullAsk) => {
      const request = await made.send({
        body: { vehicleId, channels, from, to, mode: now ? 'now' : 'when_online' },
      });
      if (request) feel.done();
      else feel.refused();
      setAsked(request !== null);
      setFound(request);
      if (request)
        setWatching({
          id: request.id,
          vehicleId: request.vehicleId,
          until: Date.now() + LIMITS.clipWatchMs,
          settled: false,
        });
      return request;
    },
    [made.send],
  );

  return {
    pull,
    asked,
    busy: made.busy,
    error: made.error,
    media: found ? firstPullMedia(found) : null,
  };
}
