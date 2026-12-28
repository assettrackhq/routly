// Asking a camera's card for a window: the draft a person edits, what the route accepts and what
// the queue says about each contract state. The contract's generated types are the only source.
import type { NewPull, SdRequest } from '@/api/schema';
import { clockOf, dayOf, localInstant } from '@/lib/readerTime';

export type PullMode = NonNullable<NewPull['mode']>;
export type PullQuality = NonNullable<NewPull['quality']>;
export type PullState = SdRequest['status'];

export const PULL_MODES: readonly PullMode[] = ['now', 'when_online'];
export const PULL_QUALITIES: readonly PullQuality[] = ['sd', 'hd'];

export interface PullDraft {
  vehicleId: string;
  channels: number[];
  fromDay: string;
  fromClock: string;
  toDay: string;
  toClock: string;
  mode: PullMode;
  quality: PullQuality;
  cardNote: string;
}

export interface PullWindow {
  fromMs: number;
  toMs: number;
}

/** The default window ends now (to the minute) and spans five minutes at most, within the limit. */
export function defaultPullDraft(
  now: Date,
  zone: string | undefined,
  longestMinutes: number,
): PullDraft {
  const longest = Math.max(1, Math.floor(longestMinutes));
  const toMs = Math.floor(now.getTime() / 60_000) * 60_000;
  const fromMs = toMs - Math.min(5, longest) * 60_000;
  const from = new Date(fromMs);
  const to = new Date(toMs);
  return {
    vehicleId: '',
    channels: [],
    fromDay: dayOf(from, zone),
    fromClock: clockOf(from, zone),
    toDay: dayOf(to, zone),
    toClock: clockOf(to, zone),
    mode: 'when_online',
    quality: 'sd',
    cardNote: '',
  };
}

const NOT_LOCAL =
  'Enter a real local day (YYYY-MM-DD) and time (HH:MM). A time skipped by a clock change does not exist.';

/** The chosen local wall times as instants in the reader's zone, or why they cannot be used. */
export function pullWindow(
  draft: Pick<PullDraft, 'fromDay' | 'fromClock' | 'toDay' | 'toClock'>,
  zone: string | undefined,
): PullWindow | { error: string } {
  const from = localInstant(draft.fromDay.trim(), draft.fromClock.trim(), zone);
  if (from === null) return { error: NOT_LOCAL };
  const to = localInstant(draft.toDay.trim(), draft.toClock.trim(), zone);
  if (to === null) return { error: NOT_LOCAL };
  if (to <= from) return { error: 'The period must end after it starts.' };
  return { fromMs: from, toMs: to };
}

export interface PullRequestLimits {
  readonly longestMinutes: number;
  readonly zone: string | undefined;
  /** Only a person holding card.write may send the optional card note. */
  readonly cardNoteAllowed: boolean;
}

export interface PullRequestCheck {
  body: NewPull | null;
  error: string | null;
}

/** One validated POST /v1/sd/requests body, with the six named fields always present. */
export function pullRequestBody(draft: PullDraft, limits: PullRequestLimits): PullRequestCheck {
  if (!draft.vehicleId) return { body: null, error: 'Choose a unit.' };
  const channels = [...new Set(draft.channels)]
    .filter((channel) => Number.isInteger(channel) && channel >= 1)
    .sort((a, b) => a - b);
  if (channels.length === 0) return { body: null, error: 'Choose one or more channels.' };
  const window = pullWindow(draft, limits.zone);
  if ('error' in window) return { body: null, error: window.error };
  const longest = Math.max(1, Math.floor(limits.longestMinutes));
  if (window.toMs - window.fromMs > longest * 60_000)
    return { body: null, error: `At most ${longest} minutes in one pull.` };
  const from = new Date(window.fromMs).toISOString();
  const note = draft.cardNote.trim();
  const body: NewPull = {
    vehicleId: draft.vehicleId,
    channels,
    from,
    to: new Date(window.toMs).toISOString(),
    mode: draft.mode,
    quality: draft.quality,
    ...(limits.cardNoteAllowed && note ? { card: { at: from, note } } : {}),
  };
  return { body, error: null };
}

/** The server's progress is a fraction of one; a value outside it is clamped for the bar. */
export const pullProgress = (value: number): number =>
  Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

type StateFacts = Pick<
  SdRequest,
  'status' | 'mode' | 'mediaIds' | 'error' | 'attempts' | 'progress'
>;

const STATE_DETAIL: Record<PullState, (request: StateFacts) => string> = {
  queued: (request) =>
    request.mode === 'now'
      ? 'Queued for the camera. A now pull is tried at once and stops if the camera does not answer.'
      : 'Queued for the camera. The install asks it when the camera can take the pull.',
  waiting: () => 'Waiting for the camera to dial in. It is asked again when the camera connects.',
  running: (request) =>
    `The camera is sending this window. The install reports ${Math.round(pullProgress(request.progress) * 100)}% so far.`,
  done: (request) =>
    request.mediaIds.length > 0
      ? `Pulled. ${request.mediaIds.length} ${request.mediaIds.length === 1 ? 'file is' : 'files are'} in the library.`
      : 'Pulled, but no stored media is attached yet.',
  failed: (request) =>
    `Failed after ${request.attempts} ${request.attempts === 1 ? 'attempt' : 'attempts'}${
      request.error ? `: ${request.error}` : '.'
    }`,
};

export const pullStateDetail = (request: StateFacts): string =>
  STATE_DETAIL[request.status]?.(request) ?? 'The install reported a state this app does not know.';
