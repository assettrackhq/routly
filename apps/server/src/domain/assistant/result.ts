// What of a fleet read may cross the model boundary: numbers, ids, names and states a question is
// answered from, never links, clip passwords or free text somebody wrote. A person can type a
// sentence aimed at the model into a note, an address or a template; the model needs none of them.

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
  'purpose',
  'subject',
  'template',
  'templates',
  'text',
]);

/// Keys that name a link, a secret or an identity of the fleet's devices. The value goes whole,
/// whether a string or an object, so no token or device identity reaches the provider.
const NOT_FOR_MODEL =
  /password|passcode|secret|credential|token|url|uri|href|link|webhook|^vin$|^ident$/i;

/// A link left in a kept string, such as `result` or an error a tool returned. A share link is
/// either absolute or the `/s/<token>` path when the install has no public host configured.
const LINK = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+|\bwww\.[^\s"'<>]+|(?:^|\s)\/s\/[^\s"'<>]+/gi;
const LINK_REMOVED = '[link removed]';

const prose = (value: unknown): boolean =>
  typeof value === 'string' ||
  (Array.isArray(value) && value.some((part) => typeof part === 'string'));

const plain = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || value instanceof Date)
    return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
};

const text = (value: string): string => value.replace(LINK, LINK_REMOVED);

/** The value as the model may see it, at any depth; dates and primitives other than links stay. */
export function forModel(value: unknown): unknown {
  if (typeof value === 'string') return text(value);
  if (Array.isArray(value)) return value.map(forModel);
  if (!plain(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, part] of Object.entries(value)) {
    const bare = key.toLowerCase();
    if (NOT_FOR_MODEL.test(key)) continue;
    if (FREE_TEXT.has(bare) && prose(part)) continue;
    out[key] = forModel(part);
  }
  return out;
}
