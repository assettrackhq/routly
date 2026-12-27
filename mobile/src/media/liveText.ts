import type { LiveError } from '@/api/schema';

export const LIVE_SESSION_ENDED = 'Your session expired. Sign in again, then try the camera.';

/** Camera and gateway refusals are different problems, even when their HTTP statuses are near. */
export function liveFailure(
  status: number,
  fault?: LiveError['fault'],
  serverMessage?: string,
): string {
  if (status === 401) return LIVE_SESSION_ENDED;
  if (status === 409 && fault === 'offline') {
    return 'The camera is offline. Try again when it reconnects.';
  }
  if (status === 409 && fault === 'quiet') {
    return 'The camera accepted the request but then went quiet. Try again.';
  }
  if (status === 429) return 'The camera is busy with another request. Try again shortly.';
  if (status === 502) return 'The gateway could not start the camera. Try again.';
  if (status === 503) return 'This install has no gateway, so live video is unavailable.';
  if (serverMessage) return serverMessage.charAt(0).toUpperCase() + serverMessage.slice(1);
  return `The install refused the camera request (${status}).`;
}

/** Native playback exposes no typed HTTP result; only an explicit 401 means an expired session. */
export function playerFailure(message: string): { error: string; expired: boolean } {
  if (/(^|\D)401(\D|$)/.test(message)) return { error: LIVE_SESSION_ENDED, expired: true };
  const detail = message.trim();
  return {
    error: `The player could not play this stream${detail ? `: ${detail}` : '.'}`,
    expired: false,
  };
}
