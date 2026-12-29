// OpenAI's signed tokens, checked against the keys OpenAI publishes. The ID token names the
// person and the issued client; the access token names the scopes the plan granted. Neither is
// stored unverified, and nothing from a token that fails is kept.
import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { AUTH_ISSUER, ChatGptError, isRecord, PLAN_SCOPE, RESOURCE } from './chatgpt.js';

export const JWKS_URL = `${AUTH_ISSUER}/.well-known/jwks.json`;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

type Jwk = { kid?: string; kty?: string; n?: string; e?: string };
type Cache = { keys: Jwk[]; at: number };
let cached: Cache | null = null;
const JWKS_LIFE_MS = 60 * 60 * 1000;

const jwkOf = (value: unknown): Jwk | null => {
  if (!isRecord(value)) return null;
  const field = (key: string): string | undefined => {
    const got = value[key];
    return typeof got === 'string' ? got : undefined;
  };
  return { kid: field('kid'), kty: field('kty'), n: field('n'), e: field('e') };
};

async function readJwks(fetcher: typeof fetch, fresh: boolean): Promise<Jwk[]> {
  const now = Date.now();
  if (!fresh && cached && now - cached.at < JWKS_LIFE_MS) return cached.keys;
  const response = await fetcher(JWKS_URL, { redirect: 'error' });
  if (!response.ok) throw new ChatGptError('jwks_unavailable', 'OpenAI keys could not be read.');
  const parsed: unknown = await response.json().catch(() => null);
  const raw = isRecord(parsed) && Array.isArray(parsed.keys) ? parsed.keys : [];
  const keys = raw.flatMap((item) => {
    const key = jwkOf(item);
    return key ? [key] : [];
  });
  if (!keys.length) throw new ChatGptError('jwks_unavailable', 'OpenAI published no keys.');
  cached = { keys, at: now };
  return keys;
}

/// Forgotten when an install's keys change or a test swaps the network out.
export const clearJwksCache = () => {
  cached = null;
};

const segment = (part: string): Record<string, unknown> | null => {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

function signatureFits(header: Record<string, unknown>, payload: string, sig: string, key: Jwk) {
  if (header.alg !== 'RS256') return false;
  if (typeof key.n !== 'string' || typeof key.e !== 'string') return false;
  try {
    const publicKey = createPublicKey({ key: { kty: 'RSA', n: key.n, e: key.e }, format: 'jwk' });
    return verifySignature(
      'RSA-SHA256',
      Buffer.from(payload),
      publicKey,
      Buffer.from(sig, 'base64url'),
    );
  } catch {
    return false;
  }
}

type Verified = { header: Record<string, unknown>; payload: Record<string, unknown> };

/// The payload of a token whose signature verifies against OpenAI's published keys, with the
/// issuer, audience and expiry checked. The nonce and scope are the caller's to check.
export async function verifyJwt(
  token: string,
  audience: string,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<Verified> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new ChatGptError('bad_token', 'The token is malformed.');
  const rawHeader = parts[0] ?? '';
  const rawPayload = parts[1] ?? '';
  const rawSig = parts[2] ?? '';
  const header = segment(rawHeader);
  const payload = segment(rawPayload);
  if (!header || !payload) throw new ChatGptError('bad_token', 'The token is unreadable.');
  if (header.alg !== 'RS256') throw new ChatGptError('bad_token', 'Unexpected signing algorithm.');
  const kid = header.kid;
  let keys = await readJwks(fetcher, false);
  let key = typeof kid === 'string' ? keys.find((k) => k.kid === kid) : keys[0];
  if (!key) {
    keys = await readJwks(fetcher, true);
    key = typeof kid === 'string' ? keys.find((k) => k.kid === kid) : keys[0];
  }
  if (!key || !signatureFits(header, `${rawHeader}.${rawPayload}`, rawSig, key)) {
    throw new ChatGptError('bad_token', 'The token signature does not verify.');
  }
  const aud =
    typeof payload.aud === 'string'
      ? [payload.aud]
      : Array.isArray(payload.aud)
        ? payload.aud.map(String)
        : [];
  if (text(payload.iss) !== AUTH_ISSUER) {
    throw new ChatGptError('bad_token', 'The token is from another issuer.');
  }
  if (!aud.includes(audience))
    throw new ChatGptError('bad_token', 'The token is for another client.');
  if (!(Number(payload.exp) * 1000 > now))
    throw new ChatGptError('bad_token', 'The token has expired.');
  if (!text(payload.sub)) throw new ChatGptError('bad_token', 'The token names no subject.');
  return { header, payload };
}

export type IdTokenClaims = {
  sub: string;
  email: string | null;
  workspace: string | null;
  exp: number;
};

/// The ID token of one sign-in attempt: audience the issued client ID, nonce this attempt's, and
/// the returned subject, email and workspace (when the auth metadata names one).
export async function verifyIdToken(
  input: { token: string; clientId: string; nonce: string },
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<IdTokenClaims> {
  const { payload } = await verifyJwt(input.token, input.clientId, fetcher, now);
  if (text(payload.nonce) !== input.nonce) {
    throw new ChatGptError('bad_id_token', 'The ID token belongs to another attempt.');
  }
  const auth = payload['https://api.openai.com/auth'];
  const meta: Record<string, unknown> = isRecord(auth) ? auth : {};
  return {
    sub: text(payload.sub),
    email: text(payload.email) || null,
    workspace: text(meta.workspace_id) || text(meta.chatgpt_account_id) || null,
    exp: Number(payload.exp),
  };
}

/// The scope and subject claims of an access token for the Responses API, after its signature,
/// issuer, audience and expiry are checked. The subject is compared with the ID token's before
/// the token is stored, so a token issued to another subject cannot land on this connection.
export async function accessTokenClaims(
  token: string,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<{ scope: string; sub: string }> {
  const { payload } = await verifyJwt(token, RESOURCE, fetcher, now);
  return { scope: text(payload.scope), sub: text(payload.sub) };
}

/// The granted scopes hold plan permission only when `chatgpt.tokens.use.direct` is among them.
/// A valid ID token alone does not authorise inference on the person's plan.
export const hasPlanScope = (scope: string) => scope.split(/\s+/).includes(PLAN_SCOPE);
