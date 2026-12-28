// Calendar days on tachograph due dates are the wire's `YYYY-MM-DD` values, never instants: noon
// UTC keeps the printed day independent of the phone's timezone.
import type {
  TachoDayTotals,
  TachoDue,
  TachoFile,
  TachoGap,
  TachoInfringement,
  TachoLockGap,
} from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { TACHO_DUE, TACHO_KIND } from '@/domain/meta';
import { dateTime, dayLabel } from '@/lib/format';
import { dayStamp } from '@/lib/readerTime';
import type { Choice } from '@/ui';

export type TachoSubject = TachoDue['subject'];
export type TachoState = TachoDue['state'];

export const SUBJECT_FILTERS: Choice<TachoSubject>[] = [
  { value: 'vehicle', label: 'Vehicle units' },
  { value: 'driver', label: 'Driver cards' },
];

export const STATE_FILTERS: Choice<TachoState>[] = (Object.keys(TACHO_DUE) as TachoState[]).map(
  (value) => ({ value, label: TACHO_DUE[value].label }),
);

export const KIND_FILTERS: Choice<TachoFile['kind']>[] = (
  Object.keys(TACHO_KIND) as TachoFile['kind'][]
).map((value) => ({ value, label: TACHO_KIND[value].label }));

export const MATCHED_FILTERS: Choice<'true' | 'false'>[] = [
  { value: 'true', label: 'Matched' },
  { value: 'false', label: 'Unmatched' },
];

export const COMPLETENESS_NOTE: Record<TachoFile['completeness'], string> = {
  full: 'Every period in the file was read.',
  partial: 'Only some periods were downloaded; any others are not in this file.',
  overview_only: 'Holds the overview and no activity records.',
  damaged:
    'The install’s metadata records this file as damaged; its activity records could not be read. That records damage and retention metadata, not that the original can still be downloaded.',
};

export const SIGNATURE_NOTE: Record<TachoFile['signature'], string> = {
  valid: 'The signature verifies against its certificate chain.',
  invalid: 'The signature does not verify.',
  chain_incomplete: 'The chain is incomplete: certificates it links to are not in the file.',
  unchecked: 'No signature check was possible.',
};

export const CARD_TYPES: Record<NonNullable<TachoFile['cardType']>, string> = {
  driver: 'Driver card',
  workshop: 'Workshop card',
  control: 'Control card',
  company: 'Company card',
};

export const GENERATIONS: Record<NonNullable<TachoFile['generation']>, string> = {
  gen1: 'Generation 1',
  gen2: 'Generation 2',
  gen2v2: 'Generation 2 v2',
};

export const isSubject = (value: string): value is TachoSubject =>
  SUBJECT_FILTERS.some((choice) => choice.value === value);

/** A bare `YYYY-MM-DD` day as a reader's calendar label; no timezone shift is possible. */
export const calendarDay = (day: string, zone = 'UTC'): string => dayLabel(day, zone);

export const lockGapText = (gap: TachoLockGap, zone?: string): string => {
  const from = gap.lockIn ? dateTime(gap.lockIn, zone) : 'unknown start';
  const to = gap.lockOut ? dateTime(gap.lockOut, zone) : 'still locked';
  return `${from} to ${to}`;
};

export const kindName = (file: TachoFile): string => TACHO_KIND[file.kind].label;

/** What the file calls itself: its upload name, or the kind when one was not given. */
export const fileTitle = (file: TachoFile): string => file.fileName ?? `${kindName(file)} file`;

/** What the file says it belongs to, as written in it. */
export function identityText(file: TachoFile): string {
  const { vin, plate, cardNumber, cardNation } = file.identity;
  const written =
    file.kind === 'card'
      ? cardNumber
        ? `${cardNumber}${cardNation ? ` (${cardNation})` : ''}`
        : ''
      : [vin, plate].filter(Boolean).join(' · ');
  return written || 'Not recorded in the file';
}

/** The install's owner of the file, or the unmatched queue it waits in. */
export const ownerText = (file: TachoFile): string =>
  file.vehicle?.name ?? file.driver?.name ?? 'Unmatched';

export function periodText(file: TachoFile, zone = 'UTC'): string {
  if (!file.firstDay || !file.lastDay) return 'No activity days read';
  return file.firstDay === file.lastDay
    ? calendarDay(file.firstDay, zone)
    : `${calendarDay(file.firstDay, zone)} – ${calendarDay(file.lastDay, zone)}`;
}

/**
 * Periods the compliance screen asks over, in days. The middle one is the limit: the stretch one
 * driver card download is due to cover, which is why it opens there.
 */
export const COMPLIANCE_PERIODS: Choice<string>[] = ['7', String(LIMITS.tachoComplianceDays), '90']
  .filter((value, at, all) => all.indexOf(value) === at)
  .map((value) => ({ value, label: `${value} days` }));

export const DEFAULT_COMPLIANCE_PERIOD = String(LIMITS.tachoComplianceDays);

const shiftDay = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The inclusive `from`/`to` days asked for a chosen period, ending today in the install's zone.
 * The phone chooses the window and nothing else: every figure shown comes from the answer.
 */
export function complianceWindow(
  days: string,
  zone: string,
  today = dayStamp(0, zone),
): { from: string; to: string } {
  const back = Math.max(0, Number(days) - 1);
  return { from: shiftDay(today, -back), to: today };
}

/** What the reading does not weigh, said on the screen the way the console says it. */
export const INDICATIVE_NOTE =
  "Indicative, read from the driver's card files against the EU driving and rest rules. Not weighed: compensation of reduced weekly rests, ferry and train interruptions, national derogations.";

export const complianceBasisText = (files: number, zone: string): string =>
  `Read from ${files} card ${files === 1 ? 'file' : 'files'}, days counted in ${zone}.`;

export const complianceGapsText = (gaps: TachoGap[], zone: string): string =>
  `No card file covers ${gaps.map((gap) => gapText(gap, zone)).join(', ')}: those days are not counted as rest.`;

export const gapNote = (gap: TachoGap): string =>
  gap.from === gap.to
    ? 'No card file covers this day; it is not counted as rest.'
    : 'No card file covers these days; they are not counted as rest.';

export const importedText = (count: number): string =>
  count === 1 ? '1 file imported' : `${count} files imported`;

export const linkedText = (company: string): string => `Linked to ${company}`;

export const RULE_LABEL: Record<TachoInfringement['rule'], string> = {
  continuous_driving: 'Continuous driving',
  daily_driving: 'Daily driving',
  weekly_driving: 'Weekly driving',
  two_week_driving: 'Two-week driving',
  daily_rest: 'Daily rest',
  daily_rest_reduced_limit: 'Reduced daily rest',
  weekly_rest: 'Weekly rest',
  weekly_rest_reduced_consecutive: 'Reduced weekly rests',
};

/** A span of minutes the way a tachograph sheet writes it, without seconds or rounding away. */
export function minutesText(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** Measured against the limit, both as the server counted them. */
export const measuredText = (infringement: TachoInfringement): string =>
  `${minutesText(infringement.measuredMinutes)} of ${minutesText(infringement.limitMinutes)}`;

/** One day's totals as written under its date, in the install's zone. */
export const dayTotalsText = (day: TachoDayTotals): string =>
  [
    `Driving ${minutesText(day.driving)}`,
    `Work ${minutesText(day.work)}`,
    `Availability ${minutesText(day.availability)}`,
    `Rest ${minutesText(day.rest)}`,
    `Unknown ${minutesText(day.unknown)}`,
  ].join(' · ');

/** A covered gap as its days: one day alone, or the run's first and last. */
export const gapText = (gap: TachoGap, zone: string): string =>
  gap.from === gap.to
    ? calendarDay(gap.from, zone)
    : `${calendarDay(gap.from, zone)} – ${calendarDay(gap.to, zone)}`;
