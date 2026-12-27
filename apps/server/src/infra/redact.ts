// Credentials as they appear in text: one place for every layer that writes or answers text where
// somebody may have pasted a key or an OAuth token, so none of them stores or returns one.

/**
 * Invisible characters that render as nothing and can be dropped between the characters of a
 * credential to slip it past a pattern: Unicode's Default_Ignorable_Code_Point covers format
 * controls, variation selectors, fillers and tag characters. Inside a match they go with the
 * credential, so `redact` hides the whole token rather than leaving it half-written.
 */
const INVISIBLE = '\\p{Default_Ignorable_Code_Point}';

/**
 * A Routly credential as it appears in text: an API key (`fsk_`), an OAuth access or refresh token
 * (`fsoa_`, `fsor_`), or an authorization code (`fsoc_`). Somebody pastes one into a report's name,
 * an event's note, a client header or an audit target, and that text comes back out through a tool
 * answer, a request log row or the audit page: the one place to catch it is on the way out. The
 * prefix and eight characters are what the console lists to tell two keys apart (`SHOWN_CHARS` in
 * `access/apikey.ts`), so that much is a public label and stays: only a ninth character or more
 * after the prefix marks a whole credential, and that is hidden to its prefix.
 *
 * Invisible characters can sit anywhere in a credential, not only in its body: between the prefix
 * letters, around the underscore, before or after any body character. They never count toward the
 * nine, so a label split by one stays a label, and the answer prints the plain prefix.
 */
const INVISIBLE_ANY = `[${INVISIBLE}]*`;
const PREFIX = `(f${INVISIBLE_ANY}s${INVISIBLE_ANY}(?:k|o${INVISIBLE_ANY}[arc]))`;
const BODY = `(?:(?:${INVISIBLE_ANY})[A-Za-z0-9_-]){9,}${INVISIBLE_ANY}`;
const SECRET_IN_TEXT = new RegExp(`${PREFIX}${INVISIBLE_ANY}_${BODY}`, 'gu');
const ONLY_INVISIBLE = new RegExp(`[${INVISIBLE}]`, 'gu');

export const redact = (text: string) =>
  text.replace(
    SECRET_IN_TEXT,
    (_match, prefix: string) => `${prefix.replace(ONLY_INVISIBLE, '')}_…`,
  );

/** A name or label shown on a screen: characters no screen can show are dropped, a credential hidden. */
export const displayText = (raw: string): string => redact(raw.replace(/[\p{Cc}\p{Cf}]/gu, ''));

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
