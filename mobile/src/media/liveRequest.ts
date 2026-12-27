// Live playback asks a session of its gateway, then plays the resulting HLS playlist.
import { ApiError, receive } from '@/api/client';
import type { LiveBody, LiveError } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { liveFailure } from './liveText';

/** A wait that ends early, without an error, when `signal` aborts. */
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done) => {
    const end = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', end);
      done();
    };
    const timer = setTimeout(end, ms);
    signal?.addEventListener('abort', end);
  });

const stopped = () => new ApiError(0, 'The view was closed.');

const failure = async (answer: Response): Promise<ApiError> => {
  const body = (await answer.json().catch(() => null)) as Partial<LiveError> | null;
  const message = typeof body?.error === 'string' ? body.error : undefined;
  return new ApiError(answer.status, liveFailure(answer.status, body?.fault, message));
};

/**
 * A camera still dialling in answers 502 or 409; it is asked again a few times before giving up.
 * Once `signal` aborts the request in flight is cut off and no further ask is made. An ask whose
 * answer had already arrived resolves all the same, so the caller must still stop the stream.
 */
export async function openLive(
  base: string,
  vehicleId: string,
  body: LiveBody,
  signal?: AbortSignal,
  cookie?: string,
): Promise<void> {
  for (let left = LIMITS.startTries; ; left--) {
    if (signal?.aborted) throw stopped();
    try {
      let retry = false;
      await receive(
        base,
        'post',
        '/v1/live/{vehicleId}',
        { params: { vehicleId }, body, cookie, signal },
        async (answer) => {
          retry = left > 1 && (answer.status === 502 || answer.status === 409);
          if (retry) await answer.body?.cancel();
          else if (!answer.ok) throw await failure(answer);
        },
        true,
      );
      if (!retry) return;
      await pause(LIMITS.startAgainMs, signal);
    } catch (reason) {
      throw signal?.aborted ? stopped() : reason;
    }
  }
}
