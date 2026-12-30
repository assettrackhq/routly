// What of a fleet read may cross the model boundary: numbers, ids, names and states a question is
// answered from, never links, clip passwords or free text somebody wrote. A person can type a
// sentence aimed at the model into a note, an address or a template; the model needs none of them.
import { PROSE_SOURCE, plain, proseKeysOf } from '../../reports/prose.js';

/// Keys whose value is prose or an external destination, at any depth. A count under `comments`
/// stays: only a string or a list holding strings is prose the model never needs.
const FREE_TEXT = new Set([
  'address',
  'addresses',
  'alertname',
  'body',
  'comment',
  'comments',
  'createdbyname',
  'description',
  'note',
  'notes',
  'outcome',
  'place',
  'placename',
  'purpose',
  'subject',
  'template',
  'templates',
  'text',
]);

/// Keys that name a link, a secret or an identity of the fleet's devices. The value goes whole,
/// whether a string or an object, so no token or device identity reaches the provider.
const NOT_FOR_MODEL =
  /^(?:password|passcode|secret|credential|token|url|uri|href|link|webhook|vin|ident)s?$/i;

/// A key's camel-case and separator words, so `hourlyEvents` and `duringShift` keep their numbers
/// while `shareUrl` drops its link.
const keyWords = (key: string): string[] =>
  key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
const notForModel = (key: string): boolean =>
  keyWords(key).some((word) => NOT_FOR_MODEL.test(word));

/// A link left in a kept string, such as `result` or an error a tool returned. A share link is
/// either absolute or the `/s/`, `/share/` or `/shared/` path when the install has no public host
/// configured: a leading word character or slash keeps `km/s` and a path already inside a segment.
const LINK =
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+|\bwww\.[^\s"'<>]+|(?<![\w/])\/(?:s|share|shared)\/[A-Za-z0-9_-]+/gi;
const LINK_REMOVED = '[link removed]';
const WITHHELD = '[withheld]';

const prose = (value: unknown): boolean =>
  typeof value === 'string' ||
  (Array.isArray(value) && value.some((part) => typeof part === 'string'));

const text = (value: string): string => value.replace(LINK, LINK_REMOVED);

/// Every key a question's prose would come back under: a metric's `as`, or the source field's own
/// name where a column or a group level names it. The spec travels in the tool's arguments or in
/// the result itself, so both are walked before any value is kept.
function keysIn(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const part of value) keysIn(part, into);
    return into;
  }
  if (!plain(value)) return into;
  for (const key of proseKeysOf(value)) into.add(key);
  for (const part of Object.values(value)) keysIn(part, into);
  return into;
}

const asksProse = (value: Record<string, unknown>): boolean =>
  typeof value.field === 'string' && PROSE_SOURCE.has(value.field.toLowerCase());

function rewrite(value: unknown, keys: Set<string>, inRow = false): unknown {
  if (typeof value === 'string') return text(value);
  if (Array.isArray(value)) return value.map((part) => rewrite(part, keys, inRow));
  if (!plain(value)) return value;
  const out: Record<string, unknown> = {};
  const onProse = asksProse(value);
  /// A report answer is the one place a prose column's alias can name a value; a saved
  /// definition that carries the same spec keeps its own `field` and `id` properties.
  const answer =
    Array.isArray(value.rows) && ('columns' in value || 'totals' in value || 'ranAt' in value);
  for (const [key, part] of Object.entries(value)) {
    const bare = key.toLowerCase();
    if (notForModel(key)) continue;
    if (FREE_TEXT.has(bare) && prose(part)) continue;
    /// A condition a question filters a prose field by: the field stays, its value does not.
    if (onProse && bare === 'value') {
      out[key] = WITHHELD;
      continue;
    }
    if (inRow && keys.has(key) && prose(part)) continue;
    const childRow = inRow || (answer && (bare === 'rows' || bare === 'totals'));
    out[key] = rewrite(part, keys, childRow);
  }
  return out;
}

/**
 * The value as the model may see it, at any depth; dates and primitives other than links stay.
 * `args` is what the model called the tool with: a report's own spec names the aliases its prose
 * columns come back under, so rows read from a prose field are held back under any renamed key.
 */
export function forModel(value: unknown, args: Record<string, unknown> = {}): unknown {
  const keys = keysIn(args);
  keysIn(value, keys);
  return rewrite(value, keys);
}
