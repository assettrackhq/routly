// Where a client outside reaches this install, for documents that have to name an absolute address.
// FS_PUBLIC_URL is the canonical https origin and no request header can change it. Without it the
// only address trusted is the loopback name a local run answers on: any other Host, and any scheme a
// proxy reports, would let whoever sent the request choose the issuer the OAuth documents publish.
// A public install therefore names its address once in FS_PUBLIC_URL; a malformed Host is refused
// either way, never echoed.
import { env } from '../config/env.js';

/// Letters, digits, dots and dashes, with a port or an IPv6 address in brackets. A label cannot
/// start or end with a dash and is never empty, so a nonsense name is not repeated back as an
/// issuer. Anything else is not a name a client could dial anyway.
const NAME_SRC = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*';
const NAME = new RegExp(`^${NAME_SRC}$`, 'i');
const IPV6 = /^\[[0-9a-f:]+\]$/i;
const PORT = /:\d{1,5}$/;
export const HOST = new RegExp(`^(?:\\[[0-9a-f:]+\\]|${NAME_SRC})(?::\\d{1,5})?$`, 'i');

/// Whether a host is the machine serving the request: the one place plain http may name it.
export const loopbackHost = (host: string): boolean => {
  const name = host.replace(PORT, '').toLowerCase();
  return name === 'localhost' || name === '127.0.0.1' || name === '[::1]';
};

/// Null when no name can be made from the request and the install has no configured origin: a caller
/// that would otherwise be handed a host it chose and this server did not check.
export function publicOrigin(
  headers: Headers,
  requestUrl: string,
  configured = env.publicOrigin,
): string | null {
  if (configured !== '') {
    const set = new URL(configured);
    if (set.protocol === 'http:' && !loopbackHost(set.host)) return null;
    return configured;
  }

  const asked = headers.get('host');
  let host: string;
  if (asked === null) {
    /// No Host header at all is not a forged host: the request URL carries the name the server was
    /// reached under, and it goes through the same check. A Host that was sent and does not fit is
    /// refused, never replaced with a value the caller did not send.
    try {
      host = new URL(requestUrl).host;
    } catch {
      return null;
    }
  } else {
    host = asked.trim();
  }
  if (!HOST.test(host)) return null;
  const hostname = host.replace(PORT, '');
  if (!IPV6.test(hostname) && !NAME.test(hostname)) return null;

  /// Only the machine serving the request may stand in for a configured origin: a public name
  /// arriving in a Host header is the caller's choice, not this install's address.
  if (!loopbackHost(host)) return null;

  /// A proxy may append its own entry: the first token is the scheme the client used.
  const forwarded = (headers.get('x-forwarded-proto') ?? '').split(',')[0]?.trim().toLowerCase();
  let scheme = forwarded === 'https' || forwarded === 'http' ? forwarded : '';
  if (!scheme) {
    try {
      scheme = new URL(requestUrl).protocol.replace(/:$/, '');
    } catch {
      scheme = '';
    }
  }
  if (scheme !== 'http' && scheme !== 'https') scheme = 'https';

  return `${scheme}://${host.toLowerCase()}`;
}
