// Credentials as they appear in text: one place for every layer that writes or answers text where
// somebody may have pasted a key or an OAuth token, so none of them stores or returns one.

/**
 * Invisible characters that render as nothing and can be dropped between the characters of a
 * credential to slip it past a pattern. Inside a match they go with the credential, so `redact`
 * hides the whole token rather than leaving it half-written.
 */
const INVISIBLE = '\\u00ad\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\ufeff';

/**
 * A Routly credential as it appears in text: an API key (`fsk_`), an OAuth access or refresh token
 * (`fsoa_`, `fsor_`), or an authorization code (`fsoc_`). Somebody pastes one into a report's name,
 * an event's note, a client header or an audit target, and that text comes back out through a tool
 * answer, a request log row or the audit page: the one place to catch it is on the way out. The
 * prefix and eight characters are what the console lists to tell two keys apart (`SHOWN_CHARS` in
 * `access/apikey.ts`), so that much is a public label and stays: only a ninth character or more
 * after the prefix marks a whole credential, and that is hidden to its prefix.
 */
const SECRET_IN_TEXT = new RegExp(`(fsk|fsoa|fsor|fsoc)_(?:[A-Za-z0-9_-]|[${INVISIBLE}]){9,}`, 'g');

export const redact = (text: string) => text.replace(SECRET_IN_TEXT, '$1_…');

/** The same pass over a whole value: strings, keys, arrays, however deep, dates left as they are. */
export function scrub<T>(value: T): T {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map(scrub) as T;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [redact(k), scrub(v)]),
    ) as T;
  }
  return value;
}
