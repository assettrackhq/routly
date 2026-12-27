// Every choice that decides which alarms reach one person. The install stores the whole set, so
// each write carries all six fields: what the person changed laid over what the server holds now.
// The pure rules mirror `packages/contract/src/plain/notifying.ts` because mobile is outside the
// workspace and its generated schema carries types only.

import { same } from '@/api/same';
import type { Me, Mute, Notifying, QuietHours } from '@/api/schema';

/** What somebody who never opened the screen hears: the install's plain set. */
export const PLAIN_NOTIFYING: Notifying = {
  desktop: true,
  atLeast: 0,
  types: [],
  groups: [],
  quiet: null,
  mutes: [],
};

/** From `me`; a null row is somebody who never saved one, shown with the plain values. */
export const notifyingOf = (saved: Partial<Notifying> | null | undefined): Notifying => ({
  ...PLAIN_NOTIFYING,
  ...saved,
});

export const SEVERITY_MIN = 0;
export const SEVERITY_MAX = 10;
export const SEVERITIES = Array.from(
  { length: SEVERITY_MAX - SEVERITY_MIN + 1 },
  (_, at) => SEVERITY_MIN + at,
);

export const severityValue = (value: number): number =>
  Math.min(SEVERITY_MAX, Math.max(SEVERITY_MIN, Math.round(value)));

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

export const isClock = (text: string): boolean => CLOCK.test(text);

export const isZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

/** The phone's own zone, or UTC when the runtime cannot name one. */
export const deviceZone = (): string => {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof zone === 'string' && isZone(zone)) return zone;
  } catch {
    // A runtime without Intl still has to offer a zone the server knows.
  }
  return 'UTC';
};

/** What a first switch-on offers: a night, in the reader's zone. */
export const nightHours = (zone = deviceZone()): QuietHours => ({
  from: '22:00',
  to: '07:00',
  zone,
  letCritical: true,
});

const minutesOf = (clock: string): number => {
  const [hours = 0, mins = 0] = clock.split(':').map(Number);
  return hours * 60 + mins;
};

const minuteIn = (now: Date, zone: string): number | null => {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const read = (kind: string) => Number(parts.find((one) => one.type === kind)?.value ?? 0);
    return read('hour') * 60 + read('minute');
  } catch {
    return null;
  }
};

/** The server's rule: from after to runs over midnight; equal times are no quiet hours. */
export function isQuiet(quiet: QuietHours | null, now: Date): boolean {
  if (!quiet) return false;
  const at = minuteIn(now, quiet.zone);
  const from = minutesOf(quiet.from);
  const to = minutesOf(quiet.to);
  if (at === null || from === to) return false;
  return from < to ? at >= from && at < to : at >= from || at < to;
}

export const quietOverMidnight = (quiet: QuietHours): boolean =>
  minutesOf(quiet.from) > minutesOf(quiet.to);
export const quietEmpty = (quiet: QuietHours): boolean =>
  minutesOf(quiet.from) === minutesOf(quiet.to);

export const sameMute = (a: Mute, b: Mute): boolean => a.unitId === b.unitId && a.type === b.type;
export const muteKey = (mute: Mute): string => `${mute.unitId ?? '*'}:${mute.type ?? '*'}`;

/** The mutes still in force; the install drops an ended one whenever the set is written. */
export const liveMutes = (mutes: Mute[], now: Date): Mute[] =>
  mutes.filter((one) => one.until === null || Date.parse(one.until) > now.getTime());

/** Asking twice for the same target keeps one mute, with the newer end. */
export const addMute = (mutes: Mute[], mute: Mute): Mute[] => [
  ...mutes.filter((one) => !sameMute(one, mute)),
  mute,
];

export const dropMute = (mutes: Mute[], target: Mute): Mute[] =>
  mutes.filter((one) => !sameMute(one, target));

export type MuteSpan = '1h' | '8h' | '24h' | 'forever';

const MUTE_SPAN_MS: Record<Exclude<MuteSpan, 'forever'>, number> = {
  '1h': 60 * 60 * 1000,
  '8h': 8 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
};

/** The spans a person picks from when a mute starts; forever stays until it is taken off. */
export const MUTE_SPANS: { value: MuteSpan; label: string }[] = [
  { value: '1h', label: 'For 1 hour' },
  { value: '8h', label: 'For 8 hours' },
  { value: '24h', label: 'For 24 hours' },
  { value: 'forever', label: 'Until removed' },
];

export const muteUntil = (span: MuteSpan, now = new Date()): string | null =>
  span === 'forever' ? null : new Date(now.getTime() + MUTE_SPAN_MS[span]).toISOString();

/** How a mute reads in a list: what it covers, once the names are known. */
export function muteLabel(
  mute: Mute,
  unitName: (id: string) => string,
  typeName: (type: string) => string,
): string {
  const unit = mute.unitId ? unitName(mute.unitId) : null;
  const type = mute.type ? typeName(mute.type) : null;
  if (unit && type) return `${type} on ${unit}`;
  if (unit) return unit;
  if (type) return type;
  return 'Everything';
}

function mergeMutes(previous: Mute[], held: Mute[], fresh: Mute[]): Mute[] {
  const before = new Map(previous.map((one) => [muteKey(one), one]));
  const after = new Map(held.map((one) => [muteKey(one), one]));
  const removed = new Set([...before.keys()].filter((key) => !after.has(key)));
  const edited = new Map([...after].filter(([key, one]) => !same(before.get(key), one)));
  const merged = fresh
    .filter((one) => !removed.has(muteKey(one)))
    .map((one) => edited.get(muteKey(one)) ?? one);
  for (const [key, one] of edited) {
    if (!merged.some((item) => muteKey(item) === key)) merged.push(one);
  }
  return merged;
}

/**
 * Fresh server choices with only the fields this person changed laid over them. A change made
 * elsewhere survives; what the person edited here still wins.
 */
export function mergeNotifying(previous: Notifying, held: Notifying, fresh: Notifying): Notifying {
  return {
    desktop: held.desktop === previous.desktop ? fresh.desktop : held.desktop,
    atLeast: held.atLeast === previous.atLeast ? fresh.atLeast : held.atLeast,
    types: same(held.types, previous.types) ? fresh.types : held.types,
    groups: same(held.groups, previous.groups) ? fresh.groups : held.groups,
    quiet: same(held.quiet, previous.quiet) ? fresh.quiet : held.quiet,
    mutes: mergeMutes(previous.mutes, held.mutes, fresh.mutes),
  };
}

/** The whole set as it should be saved, expired mutes dropped the way the install drops them. */
export function preparedNotifying(
  previous: Notifying,
  held: Notifying,
  fresh: Notifying,
  now = new Date(),
): Notifying {
  const merged = mergeNotifying(previous, held, fresh);
  return { ...merged, mutes: liveMutes(merged.mutes, now) };
}

/**
 * Reloads the person first, so a change made elsewhere survives and the person's own edits still
 * win. An offline or refused reload never writes the stale whole set; both callers keep the form
 * standing and show the reason.
 */
export type SaveResult =
  | { ok: true; notifying: Notifying }
  | { ok: false; source: 'reload' | 'write'; reason: string | null };

const failureReason = (reason: unknown): string =>
  reason instanceof Error ? reason.message : String(reason);

async function saveAfterReload(
  reload: () => Promise<Pick<Me, 'notifying'>>,
  send: (body: Notifying) => Promise<unknown | null>,
  build: (fresh: Notifying) => Notifying,
): Promise<SaveResult> {
  let fresh: Notifying;
  try {
    fresh = notifyingOf((await reload()).notifying);
  } catch (reason) {
    return { ok: false, source: 'reload', reason: failureReason(reason) };
  }
  const body = build(fresh);
  try {
    if ((await send(body)) === null) return { ok: false, source: 'write', reason: null };
  } catch (reason) {
    return { ok: false, source: 'write', reason: failureReason(reason) };
  }
  return { ok: true, notifying: body };
}

export const saveNotifying = (
  previous: Notifying,
  held: Notifying,
  reload: () => Promise<Pick<Me, 'notifying'>>,
  send: (body: Notifying) => Promise<unknown | null>,
  now = new Date(),
): Promise<SaveResult> =>
  saveAfterReload(reload, send, (fresh) => preparedNotifying(previous, held, fresh, now));

/** Applies an explicitly chosen mute to the fresh set, even when the cached set already had it. */
export const saveNewMute = (
  mute: Mute,
  reload: () => Promise<Pick<Me, 'notifying'>>,
  send: (body: Notifying) => Promise<unknown | null>,
  now = new Date(),
): Promise<SaveResult> =>
  saveAfterReload(reload, send, (fresh) => ({
    ...fresh,
    mutes: liveMutes(addMute(fresh.mutes, mute), now),
  }));
