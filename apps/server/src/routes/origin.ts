// A write from another site's page is refused before any route sees it. The session cookie is
// SameSite=Lax, which already keeps it off a cross-site POST, but a sibling subdomain counts as the
// same site, and a body sent as text/plain skips the CORS preflight and still parses as JSON here.
import type { MiddlewareHandler } from 'hono';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/// The gateway signs its batches and an agent or chat app sends a bearer token or a public client's
/// form: neither carries a cookie to abuse, and neither is a browser to name an origin. Only these
/// exact paths, never a prefix a future cookie-authenticated route could share with them.
const ELSEWHERE = new Set(['/v1/ingest', '/v1/mcp', '/v1/oauth/token', '/v1/oauth/revoke']);

/**
 * Whether the browser says this request came from a page of another origin. Sec-Fetch-Site is the
 * browser's own answer and is read first; Origin against Host covers a browser too old to send it.
 * A request with neither is not from a browser, so there is no ambient cookie for it to ride on.
 */
export function crossOrigin(headers: Headers): boolean {
  const site = headers.get('sec-fetch-site');
  if (site) return site !== 'same-origin' && site !== 'none';
  const origin = headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).host !== headers.get('host');
  } catch {
    return true;
  }
}

export const sameOrigin: MiddlewareHandler = async (c, next) => {
  if (!SAFE.has(c.req.method) && !ELSEWHERE.has(c.req.path) && crossOrigin(c.req.raw.headers)) {
    return c.json({ error: 'a write from another origin' }, 403);
  }
  await next();
};
