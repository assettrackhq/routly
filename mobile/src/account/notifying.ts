// Every choice that decides which alarms reach one person. The install stores the whole set, so
// each write carries all six fields: what the person changed laid over what the server holds now.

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
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const isClock = (text: string): boolean => CLOCK.test(text);
export const isDay = (text: string): boolean => DAY.test(text);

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

const offsetOf = (ms: number, zone: string): number | null => {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(ms));
    const read = (kind: string) => Number(parts.find((one) => one.type === kind)?.value ?? 0);
    return (
      Date.UTC(
        read('year'),
        read('month') - 1,
        read('day'),
        read('hour'),
        read('minute'),
        read('second'),
      ) - ms
    );
  } catch {
    return null;
  }
};

/**
 * The instant a calendar day and clock time name in `zone`, or null for anything unreadable. Two
 * offset passes settle the zone's own offset, including either side of a clock change.
 */
export function clockInstant(day: string, clock: string, zone: string): string | null {
  if (!DAY.test(day) || !CLOCK.test(clock) || !isZone(zone)) return null;
  const [year = 0, month = 0, date = 0] = day.split('-').map(Number);
  const [hours = 0, mins = 0] = clock.split(':').map(Number);
  const wall = Date.UTC(year, month - 1, date, hours, mins, 0);
  if (!Number.isFinite(wall)) return null;
  let guess = wall;
  for (let pass = 0; pass < 2; pass += 1) {
    const offset = offsetOf(guess, zone);
    if (offset === null) return null;
    guess = wall - offset;
  }
  return new Date(guess).toISOString();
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
 * win. A reload that fails leaves the snapshot the form opened with; a refused write returns null
 * and leaves the caller holding its edits.
 */
export async function saveNotifying(
  previous: Notifying,
  held: Notifying,
  reload: () => Promise<Pick<Me, 'notifying'>>,
  send: (body: Notifying) => Promise<unknown | null>,
  now = new Date(),
): Promise<Notifying | null> {
  let fresh = previous;
  try {
    fresh = notifyingOf((await reload()).notifying);
  } catch {
    // Offline or refused reload: the write below still carries every field of the set.
  }
  const body = preparedNotifying(previous, held, fresh, now);
  return (await send(body)) === null ? null : body;
}
