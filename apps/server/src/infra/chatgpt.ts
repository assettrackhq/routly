// Sign-in with ChatGPT (plan usage, open-source flow): the wire calls, PKCE and the ID-token check.
// A public client with no secret: the browser carries the code to a loopback listener on the
// person's own computer, and this process later verifies the ID token and stores the sealed
// tokens. Nothing here logs a token or builds a URL that carries one.
import { createHash, randomBytes } from 'node:crypto';

export const AUTH_ISSUER = 'https://auth.openai.com';
export const AUTHORIZE_URL = `${AUTH_ISSUER}/api/accounts/authorize`;
export const TOKEN_URL = `${AUTH_ISSUER}/api/accounts/oauth/token`;
export const REVOKE_URL = `${AUTH_ISSUER}/api/accounts/oauth/revoke`;
export const API_BASE = 'https://api.openai.com/v1';
/// The public Responses API, for this plan-use flow only. Never a ChatGPT `backend-api` address.
export const RESPONSES_URL = `${API_BASE}/responses`;
export const MODELS_URL = `${API_BASE}/models`;
export const RESOURCE = API_BASE;
export const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
export const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
/// The entrypoint for a first registration; never saved as the connection's client.
export const DYNAMIC_CLIENT = 'dynamic_agent_client';
/// What OpenAI shows on its consent screen: the app's actual name, used consistently.
export const AGENT_NAME = 'Routly';
/// The only loopback host a callback may use.
export const CALLBACK_HOST = '127.0.0.1';

export class ChatGptError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const randomValue = () => randomBytes(32).toString('base64url');
export const pkceChallenge = (verifier: string) =>
  createHash('sha256').update(verifier).digest('base64url');

export type Pkce = { verifier: string; challenge: string };
export const createPkce = (): Pkce => {
  const verifier = randomValue();
  return { verifier, challenge: pkceChallenge(verifier) };
};

/// The authorization URL for one attempt. `clientId` is `dynamic_agent_client` on the first
/// registration and the saved issued ID afterwards; `state` and `nonce` are fresh per attempt.
export function authorizationUrl(input: {
  clientId?: string;
  redirectUri: string;
  state: string;
  nonce: string;
  challenge: string;
  hostId: string;
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId ?? DYNAMIC_CLIENT,
    response_type: 'code',
    redirect_uri: input.redirectUri,
    scope: SCOPES,
    resource: RESOURCE,
    state: input.state,
    nonce: input.nonce,
    code_challenge: input.challenge,
    code_challenge_method: 'S256',
    ext_agent_host_id: input.hostId,
  });
  if (!input.clientId) params.set('agent_name_hint', AGENT_NAME);
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

export type Callback = {
  code?: string;
  state?: string;
  clientId?: string;
  error?: string;
};

/// What the loopback listener received. Every field stays a string; nothing is trusted until the
/// state and the ID token are checked.
export function callbackOf(url: string): Callback {
  const params = new URL(url).searchParams;
  const value = (key: string) => params.get(key) ?? undefined;
  return {
    code: value('code'),
    state: value('state'),
    clientId: value('client_id'),
    error: value('error'),
  };
}

export type TokenSet = {
  accessToken: string;
  refreshToken: string;
  idToken: string;
  expiresIn: number;
  scope: string;
};

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

async function tokenResponse(response: Response, withIdToken: boolean): Promise<TokenSet> {
  const parsed: unknown = await response.json().catch(() => null);
  const body = isRecord(parsed) ? parsed : null;
  if (!response.ok || !body) {
    const detail = body?.error;
    const code =
      (isRecord(detail) ? text(detail.code) : '') || text(detail) || `http_${response.status}`;
    throw new ChatGptError(code || 'token_failed', 'OpenAI did not issue tokens.');
  }
  const set: TokenSet = {
    accessToken: text(body.access_token),
    refreshToken: text(body.refresh_token),
    idToken: text(body.id_token),
    expiresIn: Number(body.expires_in),
    scope: text(body.scope),
  };
  if (
    !set.accessToken ||
    !set.refreshToken ||
    (withIdToken && !set.idToken) ||
    !(set.expiresIn > 0)
  ) {
    throw new ChatGptError('token_failed', 'The token response was incomplete.');
  }
  return set;
}

/// Exchanges the loopback code for tokens. The issued `client_id` is always the one saved or
/// returned on registration, never `dynamic_agent_client`.
export async function exchangeCode(
  input: { clientId: string; code: string; verifier: string; redirectUri: string },
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<TokenSet> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: input.clientId,
    code: input.code,
    code_verifier: input.verifier,
    redirect_uri: input.redirectUri,
    resource: RESOURCE,
  });
  const response = await fetcher(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    redirect: 'error',
    signal,
  });
  return tokenResponse(response, true);
}

/// Renews the access token. Each success returns a replacement refresh token, so the caller must
/// serialise refreshes for one connection. `scope` is omitted to keep the granted scopes.
export async function refreshTokens(
  input: { clientId: string; refreshToken: string },
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<TokenSet> {
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: input.clientId,
    refresh_token: input.refreshToken,
    resource: RESOURCE,
  });
  const response = await fetcher(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    redirect: 'error',
    signal,
  });
  return tokenResponse(response, false);
}

/// Revokes the renewable session at OpenAI. An empty 200 is success, including for an already
/// invalid token. A network failure or 5xx is unconfirmed: false, and the caller says so.
export async function revokeRefresh(
  input: { clientId: string; refreshToken: string },
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<boolean> {
  const form = new URLSearchParams({
    token: input.refreshToken,
    token_type_hint: 'refresh_token',
    client_id: input.clientId,
  });
  try {
    const response = await fetcher(REVOKE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      redirect: 'error',
      signal,
    });
    await response.body?.cancel().catch(() => undefined);
    return response.ok;
  } catch {
    return false;
  }
}

/// The account's own model catalogue: displayable models in the server's order. Nothing in this
/// install hardcodes the model names.
export async function listModels(
  accessToken: string,
  fetcher: typeof fetch = fetch,
): Promise<{ slug: string; displayName: string }[]> {
  const response = await fetcher(MODELS_URL, {
    headers: { authorization: `Bearer ${accessToken}` },
    redirect: 'error',
  });
  if (!response.ok) await response.body?.cancel().catch(() => undefined);
  if (!response.ok)
    throw new ChatGptError(`models_http_${response.status}`, 'Models were refused.');
  const parsed: unknown = await response.json().catch(() => null);
  const list = isRecord(parsed) && Array.isArray(parsed.models) ? parsed.models : [];
  const out: { slug: string; displayName: string }[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    if (item.visibility !== undefined && item.visibility !== 'list') continue;
    const slug = text(item.slug);
    if (!slug) continue;
    out.push({ slug, displayName: text(item.display_name) || slug });
  }
  return out;
}
