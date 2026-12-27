// Calendar days on tachograph due dates are the wire's `YYYY-MM-DD` values, never instants: noon
// UTC keeps the printed day independent of the phone's timezone.
import type { TachoDue, TachoFile, TachoLockGap } from '@/api/schema';
import { TACHO_DUE, TACHO_KIND } from '@/domain/meta';
import { dateTime, dayLabel } from '@/lib/format';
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
  damaged: 'Kept byte for byte, not missing; its activity records could not be read.',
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
