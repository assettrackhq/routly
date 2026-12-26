// The authorization server a chat app discovers before a person connects it: RFC 8414 metadata at
// /.well-known/oauth-authorization-server. The document names where the browser approves a
// connection and where the app exchanges its code, so a client never guesses a path.
import { z } from 'zod';
import { OAUTH_ACCESS } from './plain/oauth.js';
import { answer, apiError } from './primitives.js';
import type { Route } from './route.js';

/// The scopes a client may ask for. `read` and `write` are what a grant may do — the console's
/// "Read only" and "Read and change"; `offline_access` asks for a refresh token, so the connection
/// outlives the hour an access token lives.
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

export const OAUTH_ROUTES: Route[] = [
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
];
