// A chat app's Client ID Metadata Document: the app's `client_id` is an https URL that answers with
// JSON naming the app and its redirect URIs. The address was chosen by a stranger, so fetching it
// is HTTPS only, every resolved address is checked against private ranges and the connection is
// pinned to the one that was checked, redirects are not followed, and the size and the time have
// ceilings. A document that parsed is cached per organisation for `limits.oauthClient.cache`.

import { lookup as dnsLookup } from 'node:dns';
import { request } from 'node:https';
import { eq } from 'drizzle-orm';
import { limits } from '../config/limits.js';
import { db } from '../db/client.js';
import { oauthClient } from '../db/schema.js';
import { type LookupFn, pinned, refusedHost } from '../infra/outbound.js';

export interface ClientDocument {
  clientId: string;
  clientName: string;
  redirectUris: string[];
}

export type ClientLookup = { client: ClientDocument } | { error: string };

/** What one GET of the document answered: its body on 200, its status otherwise, or the refusal. */
export type FetchDocument = (
  url: string,
  maxBytes: number,
  timeoutMs: number,
  resolve: LookupFn,
) => Promise<{ status?: number; body?: string; refused?: string }>;

const UNREADABLE = 'the metadata document could not be read';
const TOO_LARGE = 'the metadata document is too large';
const TOO_LONG = 'the metadata document took too long';
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** The response fields this module reads. A node:https IncomingMessage fits it; tests pass fakes. */
export interface ClientResponse {
  statusCode?: number;
  headers: Record<string, string | string[] | number | undefined>;
  resume(): void;
  destroy(): void;
  on(event: string, listener: (...args: never[]) => void): unknown;
}

export interface ClientRequestLike {
  on(event: string, listener: (...args: never[]) => void): unknown;
  end(): void;
}

/** One GET of a document over the wire, and the request it started, to cancel or watch. */
export type SendRequest = (
  url: string,
  options: {
    method: string;
    headers: Record<string, string>;
    signal: AbortSignal;
    lookup?: unknown;
  },
  onResponse: (res: ClientResponse) => void,
) => ClientRequestLike;

/**
 * The one GET this module makes. A literal private host is refused before DNS is asked; a name is
 * resolved through `pinned`, which refuses any private answer and connects to the checked one, so
 * a name that flips between a public and a private address between check and connect goes nowhere.
 * Exported so its ceilings can be tested against an injected transport; no route calls it directly.
 */
export function fetchClientDocument(
  url: string,
  maxBytes: number,
  timeoutMs: number,
  resolve: LookupFn,
  send: SendRequest = request as unknown as SendRequest,
): ReturnType<FetchDocument> {
  const literal = refusedHost(new URL(url).hostname);
  // Node skips `lookup` for an IP literal, so the name check is the only one such a URL gets.
  if (literal) return Promise.resolve({ refused: literal });
  return new Promise((done) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (answer: { status?: number; body?: string; refused?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(answer);
    };
    /// The deadline settles the answer itself and then aborts the request: `AbortSignal.timeout`
    /// only surfaces as an `AbortError` whose cause names the timeout, so a transport that never
    /// answers, or aborts with another error shape, would still leave the caller waiting.
    const control = new AbortController();
    timer = setTimeout(() => {
      finish({ refused: TOO_LONG });
      control.abort();
    }, timeoutMs);
    const req = send(
      url,
      {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: control.signal,
        lookup: pinned(resolve),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        /// A non-200 body is never read: the response is destroyed and the request aborted, so a
        /// server that answers 302 and streams forever cannot hold the socket past the refusal.
        if (status !== 200) {
          res.destroy();
          finish({ status });
          control.abort();
          return;
        }
        const declared = Number(res.headers['content-length']);
        if (Number.isFinite(declared) && declared > maxBytes) {
          res.destroy();
          finish({ refused: TOO_LARGE });
          control.abort();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            res.destroy();
            finish({ refused: TOO_LARGE });
            control.abort();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => finish({ status, body: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', () => {
          finish({ refused: UNREADABLE });
          control.abort();
        });
      },
    );
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'PRIVATE') return finish({ refused: err.message });
      const aborted = err.code === 'ABORT_ERR' || err.name === 'AbortError';
      finish({ refused: aborted ? TOO_LONG : UNREADABLE });
    });
    req.end();
  });
}

/** Why a `client_id` cannot be one of these documents, or null when it can be tried. */
export function clientIdProblem(clientId: string): string | null {
  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    return 'the client_id is not a URL';
  }
  if (url.protocol !== 'https:') return 'the client_id must be an https address';
  if (url.username !== '' || url.password !== '') return 'the client_id carries credentials';
  if (url.hash !== '') return 'the client_id carries a fragment';
  return refusedHost(url.hostname);
}

/** Why a client may not be sent back to an address, or null when it may. */
export function redirectUriProblem(uri: string): string | null {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return 'a redirect URI is not a URL';
  }
  if (url.hash !== '') return 'a redirect URI carries a fragment';
  if (url.username !== '' || url.password !== '') return 'a redirect URI carries credentials';
  if (url.hostname.includes('*')) return 'a redirect URI uses a wildcard host';
  if (url.protocol === 'https:') return null;
  if (url.protocol === 'http:' && LOOPBACK.test(url.hostname)) return null;
  return 'a redirect URI must be https, or http on the loopback address';
}

function readDocument(body: string, clientId: string): ClientLookup {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return { error: 'the metadata document is not JSON' };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { error: 'the metadata document is not a JSON object' };
  }
  const doc = raw as Record<string, unknown>;
  if (doc.client_id !== clientId) return { error: 'the metadata document names another client_id' };
  if (typeof doc.client_name !== 'string' || doc.client_name.trim() === '') {
    return { error: 'the metadata document names no client_name' };
  }
  if (doc.client_name.trim().length > limits.oauthClient.nameChars) {
    return { error: 'the metadata document names too long a client_name' };
  }
  /// A public client: it holds no secret, so it authenticates with none.
  if (doc.token_endpoint_auth_method !== undefined && doc.token_endpoint_auth_method !== 'none') {
    return { error: 'the metadata document names another token_endpoint_auth_method' };
  }
  const uris = doc.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || !uris.every((u) => typeof u === 'string')) {
    return { error: 'the metadata document lists no redirect_uris' };
  }
  if (uris.length > limits.oauthClient.redirectUrisMost) {
    return { error: 'the metadata document lists too many redirect_uris' };
  }
  for (const uri of uris) {
    const why = redirectUriProblem(uri);
    if (why) return { error: why };
  }
  return {
    client: { clientId, clientName: doc.client_name.trim(), redirectUris: uris as string[] },
  };
}

export interface ClientOptions {
  now?: Date;
  resolve?: LookupFn;
  fetch?: FetchDocument;
}

/**
 * The app's metadata: from the organisation's cache when it was fetched within
 * `limits.oauthClient.cache`, and otherwise read from the address its `client_id` names and stored
 * there. A cached document is one this server fetched itself, never something a caller supplied.
 */
export async function resolveOAuthClient(
  clientId: string,
  options: ClientOptions = {},
): Promise<ClientLookup> {
  const problem = clientIdProblem(clientId);
  if (problem) return { error: problem };
  const now = options.now ?? new Date();
  const cached = (
    await db
      .select({
        clientId: oauthClient.clientId,
        clientName: oauthClient.clientName,
        redirectUris: oauthClient.redirectUris,
        fetchedAt: oauthClient.fetchedAt,
      })
      .from(oauthClient)
      .where(eq(oauthClient.clientId, clientId))
  )[0];
  if (cached && now.getTime() - cached.fetchedAt.getTime() < limits.oauthClient.cache) {
    return {
      client: {
        clientId: cached.clientId,
        clientName: cached.clientName,
        redirectUris: cached.redirectUris,
      },
    };
  }
  const fetched = await (options.fetch ?? fetchClientDocument)(
    clientId,
    limits.oauthClient.bytes,
    limits.oauthClient.timeout,
    options.resolve ?? (dnsLookup as unknown as LookupFn),
  );
  if (fetched.refused) return { error: fetched.refused };
  if (fetched.status !== 200 || fetched.body === undefined) {
    return { error: `the metadata document answered ${fetched.status}` };
  }
  const read = readDocument(fetched.body, clientId);
  if ('error' in read) return read;
  const row = {
    clientName: read.client.clientName,
    redirectUris: read.client.redirectUris,
    fetchedAt: now,
  };
  await db
    .insert(oauthClient)
    .values({ clientId, ...row })
    .onConflictDoUpdate({ target: [oauthClient.orgId, oauthClient.clientId], set: row });
  return read;
}
