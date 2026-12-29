// The module tabs on a unit's card, which show and in what order: one choice for every unit,
// kept in this browser. A hidden tab keeps its place, so showing it again puts it back there.

import { can } from '@/access';
import type { Me, Unit } from '@/api';
import { moveTo } from '@/components/domain/arrange';
import { hasCamera } from '@/domain/camera';
import { type Shown, shownCodec, usePersisted } from '@/lib/persist';

export const CARD_ROWS = ['info', 'timeline', 'video', 'commands'] as const;
export type CardRow = (typeof CARD_ROWS)[number];
export type Rows = Shown<CardRow>;

export const rowsCodec = shownCodec(CARD_ROWS);

export const useCardRows = () => usePersisted('fs.card.rows', '', rowsCodec);

/** The module tabs this unit has: no video without a camera and no commands for a viewer; a tab
 *  left out keeps its saved place and check for the units that do have it. */
export function unitRows(rows: Rows, unit: Unit, me: Me): Rows {
  const hidden: CardRow[] = [];
  if (!hasCamera(unit)) hidden.push('video');
  if (!can(me, 'unit.control')) hidden.push('commands');
  return rows.filter((r) => !hidden.includes(r.key));
}

/** The tabs this unit shows, in the saved order. */
export const shownTabs = (rows: Rows, unit: Unit, me: Me): CardRow[] =>
  unitRows(rows, unit, me)
    .filter((row) => row.on)
    .map((row) => row.key);

/** The tab `key` shown or hidden. */
export const showRow = (rows: Rows, key: CardRow, on: boolean) =>
  rows.map((r) => (r.key === key ? { ...r, on } : r));

/** The shown tab `key` put at place `to` among the shown tabs; the hidden ones stay put. */
export function placeRow(rows: Rows, key: CardRow, to: number) {
  const shown = rows.filter((r) => r.on);
  const target = shown[Math.min(Math.max(to, 0), shown.length - 1)];
  const from = rows.findIndex((r) => r.key === key);
  if (from < 0 || !target) return rows;
  return moveTo(rows, from, rows.indexOf(target));
}

/** The shown tab `key` moved `by` places among the shown tabs, held inside the list. */
export const shiftRow = (rows: Rows, key: CardRow, by: number) =>
  placeRow(rows, key, rows.filter((r) => r.on).findIndex((r) => r.key === key) + by);
