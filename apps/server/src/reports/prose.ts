// Fields a question reads that hold text somebody typed rather than a name, id, number or state a
// fleet question is answered from. A report answer that read one never hands its value to a model,
// whatever alias a metric gave the column, and a saved filter on one keeps its value back with it.
import { type Answer, COUNTING, type Row } from './spec.js';

export const PROSE_SOURCE = new Set([
  'address',
  'place',
  'note',
  'notes',
  'comment',
  'description',
  'outcome',
  'purpose',
  'subject',
  'template',
  'body',
  'text',
]);

/// A plain object as JSON shapes them: not a list, a date or a class instance.
export const plain = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || value instanceof Date)
    return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const list = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : plain(value) ? [value] : [];

const counts = (metric: Record<string, unknown>): boolean =>
  COUNTING.some((agg) => agg === metric.agg);

/**
 * The answer keys a question holds prose under: a dimension keeps the source field's name, a group
 * level keeps the field it groups by, and a metric takes the `as` it was given, else its field.
 */
export function proseKeysOf(query: unknown): Set<string> {
  const keys = new Set<string>();
  if (!plain(query)) return keys;
  for (const metric of list(query.metrics)) {
    if (!plain(metric) || counts(metric)) continue;
    if (typeof metric.field === 'string' && PROSE_SOURCE.has(metric.field.toLowerCase()))
      keys.add(typeof metric.as === 'string' ? metric.as : metric.field);
  }
  for (const level of list(query.groupBy)) {
    const field =
      typeof level === 'string'
        ? level
        : plain(level) && typeof level.field === 'string'
          ? level.field
          : undefined;
    if (field && PROSE_SOURCE.has(field.toLowerCase())) keys.add(field);
  }
  for (const key of list(query.columns))
    if (typeof key === 'string' && PROSE_SOURCE.has(key.toLowerCase())) keys.add(key);
  return keys;
}

/// The answer keys a count of a prose field comes back under: a count is a number whatever it
/// counted, so its column and cell stay.
function countedKeysOf(query: unknown): Set<string> {
  const keys = new Set<string>();
  if (!plain(query)) return keys;
  for (const metric of list(query.metrics)) {
    if (!plain(metric) || !counts(metric)) continue;
    if (typeof metric.field === 'string' && PROSE_SOURCE.has(metric.field.toLowerCase()))
      keys.add(typeof metric.as === 'string' ? metric.as : metric.field);
  }
  return keys;
}

const without = (row: Row, gone: (key: string) => boolean): Row =>
  Object.fromEntries(Object.entries(row).filter(([key]) => !gone(key)));

/// An answer as a model may read it: the columns, rows and totals a question read from a prose
/// field leave out, under the field's own name or any alias a metric gave it; every other value stays.
export function scrubAnswer(query: unknown, answer: Answer): Answer {
  const keys = proseKeysOf(query);
  const kept = countedKeysOf(query);
  /// A counted alias stays only while its row cells are numbers: a later prose metric under the
  /// same alias writes text into the row, and the totals line's `Total` label is no prose cell.
  /// The full answer is scanned once before any display slice cuts it.
  const text = new Set<string>();
  if (kept.size > 0) {
    for (const row of answer.rows) {
      for (const [key, value] of Object.entries(row)) {
        if (kept.has(key) && typeof value === 'string') text.add(key);
      }
    }
  }
  const gone = (key: string) =>
    kept.has(key) ? text.has(key) : keys.has(key) || PROSE_SOURCE.has(key.toLowerCase());
  return {
    ...answer,
    columns: answer.columns.filter((column) => !gone(column.key)),
    rows: answer.rows.map((row) => without(row, gone)),
    totals: answer.totals ? without(answer.totals, gone) : null,
  };
}

/// A card's answer as it goes out: rows cut to the card's limit and, when `scrub`, prose columns
/// held back. `rowsTotal` names the rows before the cut.
export function shownAnswer(query: unknown, answer: Answer, limit: number, scrub: boolean) {
  const shown = scrub ? scrubAnswer(query, answer) : answer;
  const rows = shown.rows.slice(0, limit);
  return {
    answer: { ...shown, rows },
    ...(rows.length < shown.rows.length ? { rowsTotal: shown.rows.length } : {}),
  };
}
