// The authorization server a chat app discovers before a person connects it: RFC 8414 metadata at
// /.well-known/oauth-authorization-server. The document names where the browser approves a
// connection and where the app exchanges its code, so a client never guesses a path.
import { z } from 'zod';
import { OAUTH_ACCESS } from './plain/oauth.js';
import { answer, apiError, isoDate, okAnswer } from './primitives.js';
import type { Route } from './route.js';

/// The scopes a client may ask for. `read` and `write` are what a grant may do — the console's
/// "Read only" and "Read and change"; `offline_access` asks for a refresh token, so the connection
/// outlives the hour an access token lives. A `write` grant also carries `read`, because every
/// changing tool can read and read tools declare the `read` scope.
export const OAUTH_SCOPES = ['read', 'write', 'offline_access'] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];

/// RFC 8414 metadata of this install's own authorization server, at the origin of the public
/// address. Every endpoint is on this install; `client_id_metadata_document_supported` says a
/// client registers by the URL of its own metadata document, and no other way.
export const authorizationServer = answer({
  issuer: z.string().describe('This install’s public origin, and the `iss` of every response.'),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  revocation_endpoint: z.string().describe('RFC 7009: a client ending a grant it holds.'),
  response_types_supported: z.array(z.literal('code')),
  grant_types_supported: z.array(z.enum(['authorization_code', 'refresh_token'])),
  code_challenge_methods_supported: z.array(z.literal('S256')).describe('PKCE, S256 only.'),
  client_id_metadata_document_supported: z.literal(true),
  authorization_response_iss_parameter_supported: z.literal(true),
  token_endpoint_auth_methods_supported: z.array(z.literal('none')),
  scopes_supported: z.array(z.enum(OAUTH_SCOPES)),
}).meta({ id: 'AuthorizationServer' });
export type AuthorizationServer = z.infer<typeof authorizationServer>;

/// The authorization request's parameters as the app sent them to the authorization endpoint,
/// handed to `GET /v1/oauth/request` unchanged. Every one is text and checked by the server, so a
/// missing or nonsense value is the refusal the route describes rather than a schema error. The
/// standard parameters this install does not implement are named too: a request carrying one is
/// refused with an OAuth error, never answered as if it had not been sent.
export const OAUTH_REQUEST_PARAMS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'scope',
  'state',
  'code_challenge',
  'code_challenge_method',
  'resource',
  'prompt',
  'response_mode',
  'request',
  'request_uri',
  'nonce',
] as const;
export type OAuthRequestParam = (typeof OAUTH_REQUEST_PARAMS)[number];

/// What each parameter is, for the schema and the generated OpenAPI document.
const OAUTH_REQUEST_ABOUT: Record<OAuthRequestParam, string> = {
  response_type: 'Only `code` is supported.',
  client_id: 'The app’s Client ID Metadata Document URL.',
  redirect_uri: 'Must match one the document lists, character for character.',
  scope: 'Space-separated: `read`, `write`, `offline_access`; `read` when left out.',
  state: 'The app’s own value, handed back on the redirect.',
  code_challenge: 'PKCE S256: base64url SHA-256 of the verifier, 43 characters.',
  code_challenge_method: 'Only `S256` is accepted; a missing method or `plain` is refused.',
  resource: 'Required: this install’s MCP endpoint, `<origin>/v1/mcp`.',
  prompt: 'Not supported: only `consent` is accepted, others refused.',
  response_mode: 'Not supported: only `query` is accepted.',
  request: 'Not supported: request objects are refused.',
  request_uri: 'Not supported: request objects are refused.',
  nonce: 'Not supported: this is OAuth, not OpenID Connect.',
};

/// Built from the names above, so the schema, the server's query reader and the pending request's
/// reader cannot drift apart on a parameter name.
export const oauthRequestQuery = z.object(
  Object.fromEntries(
    OAUTH_REQUEST_PARAMS.map((key) => [
      key,
      z.string().optional().describe(OAUTH_REQUEST_ABOUT[key]),
    ]),
  ) as Record<OAuthRequestParam, z.ZodOptional<z.ZodString>>,
);

/// What the consent page shows for one authorization request. `pending` names the server-side
/// request the person answers; `redirect` is set instead when the request was refused in a way the
/// app must hear about, and is where the browser goes next.
export const oauthConsentRequest = answer({
  pending: z
    .string()
    .nullable()
    .describe(
      'The single-use request to answer, and the form’s CSRF token. Null when there is nothing to approve.',
    ),
  redirect: z
    .string()
    .nullable()
    .describe('Where to send the browser instead; set only when there is nothing to approve.'),
  app: answer({
    name: z.string().describe('The name the app’s metadata document gives itself.'),
    domain: z.string().describe('The host of the `client_id` the app is identified by.'),
  }),
  fleet: z.string().describe('The fleet’s name, as the page greets the person.'),
  choices: z
    .array(z.enum(OAUTH_ACCESS))
    .nullable()
    .describe(
      'What the person may grant: read alone, or read and write when the app asked for it. ' +
        'Null when there is nothing to approve.',
    ),
}).meta({ id: 'OAuthConsentRequest' });
export type OAuthConsentRequest = z.infer<typeof oauthConsentRequest>;

/// The person’s answer to one pending authorization request.
export const oauthConsentDecision = z
  .strictObject({
    pending: z.string().trim().min(1),
    decision: z.enum(['allow', 'deny']),
    access: z
      .enum(OAUTH_ACCESS)
      .optional()
      .describe('What the person chose to grant; `read` when left out.'),
  })
  .meta({ id: 'OAuthConsentDecision' });
export type OAuthConsentDecision = z.infer<typeof oauthConsentDecision>;

/// Where the browser goes when the consent page is done: the app’s redirect URI carrying the code,
/// or the refusal, with the app’s `state` and this install’s `iss`.
export const oauthRedirect = answer({
  redirect: z.string(),
}).meta({ id: 'OAuthRedirect' });
export type OAuthRedirect = z.infer<typeof oauthRedirect>;

/// The token endpoint's form body (RFC 6749 §4.1.3 and §6). Every client here is public — its
/// `client_id` is the URL of its own metadata document and it holds no secret — so there is no
/// client authentication, only the `client_id` the authorization request was made with.
export const oauthTokenRequest = z
  .object({
    grant_type: z
      .enum(['authorization_code', 'refresh_token'])
      .describe('The only two grants this install supports.'),
    client_id: z.string().describe('The app’s Client ID Metadata Document URL.'),
    code: z.string().optional().describe('authorization_code: the code the redirect carried.'),
    redirect_uri: z
      .string()
      .optional()
      .describe('authorization_code: exactly the redirect URI the code was sent to.'),
    code_verifier: z
      .string()
      .optional()
      .describe('authorization_code: the PKCE verifier the challenge was made from.'),
    refresh_token: z
      .string()
      .optional()
      .describe('refresh_token: a refresh token from an earlier exchange, rotated on use.'),
    resource: z
      .string()
      .describe(
        'The resource the grant is for: this install’s `/v1/mcp`, exactly as the authorization request named it.',
      ),
    scope: z
      .string()
      .optional()
      .describe('Space-separated; never widens what the person approved at consent.'),
  })
  .meta({ id: 'OAuthTokenRequest' });

/// A fresh pair under the grant: the access token opens `/v1/mcp` for `expires_in` seconds, and
/// the refresh token is rotated on every exchange and lives `FS_OAUTH_REFRESH_DAYS`.
export const oauthTokens = answer({
  access_token: z.string(),
  token_type: z.literal('Bearer'),
  expires_in: z.number().int().describe('Seconds the access token opens `/v1/mcp` for.'),
  refresh_token: z.string(),
  scope: z
    .string()
    .describe(
      'Space-separated scopes granted: `read`, `write` (which includes `read`), and `offline_access`.',
    ),
}).meta({ id: 'OAuthTokens' });

/// The refusals RFC 6749 §5.2 names. `invalid_grant` is deliberately one opaque answer: which of the
/// checks refused a code or refresh token is not something a caller gets to tell apart.
export const OAUTH_TOKEN_ERRORS = [
  'invalid_request',
  'invalid_client',
  'invalid_grant',
  'unsupported_grant_type',
  'invalid_scope',
] as const;
export type OAuthTokenErrorCode = (typeof OAUTH_TOKEN_ERRORS)[number];

/// A token or revocation endpoint refusal: `error` is one of `OAUTH_TOKEN_ERRORS`, and the optional
/// `error_description` is a sentence an app's author can act on, as RFC 6749 §5.2 defines it.
export const oauthTokenError = answer({
  error: z.enum(OAUTH_TOKEN_ERRORS).describe(`One of: ${OAUTH_TOKEN_ERRORS.join(', ')}.`),
  error_description: z.string().optional(),
}).meta({ id: 'OAuthTokenError' });

/// The revocation endpoint's form body (RFC 7009 §2.1). A public client names itself with the
/// `client_id` it was issued tokens for; only that app can end the grant behind its own token.
/// A live connection as Account lists it. The client id itself is not exposed; the app's cached
/// name and host are enough to recognise it. The person's name is present on both the own and the
/// key manager's list, so one shape serves both.
export const oauthGrantInfo = answer({
  id: z.string(),
  clientName: z.string(),
  clientDomain: z.string().describe('The host of the app’s Client ID Metadata Document URL.'),
  person: answer({ id: z.string(), name: z.string() }),
  access: z.enum(OAUTH_ACCESS),
  createdAt: isoDate,
  lastUsedAt: isoDate.nullable(),
}).meta({ id: 'OAuthGrantInfo' });
export type OAuthGrantInfo = z.infer<typeof oauthGrantInfo>;

export const oauthGrants = answer({ grants: z.array(oauthGrantInfo) }).meta({
  id: 'OAuthGrants',
});
export type OAuthGrants = z.infer<typeof oauthGrants>;

export const oauthRevokeRequest = z
  .object({
    token: z.string().describe('The access or refresh token to end the grant behind.'),
    client_id: z.string().describe('The app’s Client ID Metadata Document URL.'),
    token_type_hint: z
      .enum(['access_token', 'refresh_token'])
      .optional()
      .describe('A hint this install honours only to order a search it does across both kinds.'),
  })
  .meta({ id: 'OAuthRevokeRequest' });

export const OAUTH_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/oauth/grants',
    summary: "The signed-in person's live connected apps.",
    action: null,
    answers: { 200: oauthGrants, 401: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/oauth/grants/all',
    summary: "Every person's live connected apps, each naming the person who approved it.",
    action: 'keys.write',
    answers: { 200: oauthGrants, 401: apiError, 403: apiError, 413: apiError },
  },
  {
    method: 'delete',
    path: '/v1/oauth/grants/{id}',
    summary:
      'Disconnect an app. Its owner may end it; whoever may manage keys may end anyone’s. ' +
      'Every token behind the grant stops at once.',
    action: null,
    answers: { 200: okAnswer, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/.well-known/oauth-authorization-server',
    summary: 'Where a chat app sends a person to approve a connection, and exchanges its code.',
    action: null,
    answers: { 200: authorizationServer, 400: apiError },
  },
  {
    method: 'get',
    path: '/v1/oauth/request',
    summary:
      'What a signed-in person is asked to approve for an app’s authorization request: the app, ' +
      'the fleet, and the access the app asked for. A request refused against a valid app and ' +
      'redirect URI answers where to send the browser instead.',
    action: null,
    query: oauthRequestQuery,
    answers: { 200: oauthConsentRequest, 400: apiError, 401: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/oauth/consent',
    summary:
      'Approve or refuse an authorization request. Approving connects the app and answers the ' +
      'redirect carrying a short-lived code; refusing answers the redirect carrying ' +
      '`access_denied`. Refused in a session opened for someone else.',
    action: null,
    body: oauthConsentDecision,
    answers: {
      200: oauthRedirect,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/oauth/token',
    summary:
      'Exchange an authorization code, or rotate a refresh token, for an access token and a fresh ' +
      'refresh token. Form-encoded, as RFC 6749 defines it; the grant is never widened.',
    action: null,
    form: true,
    body: oauthTokenRequest,
    answers: { 200: oauthTokens, 400: oauthTokenError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/oauth/revoke',
    summary:
      'End the grant behind an access or refresh token (RFC 7009). A token this install does not ' +
      'know, or one another app holds, still answers 200: the endpoint says nothing about tokens.',
    action: null,
    form: true,
    body: oauthRevokeRequest,
    answers: { 200: okAnswer, 400: oauthTokenError, 413: apiError },
  },
];
