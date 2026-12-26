// The authorization server a chat app discovers before a person connects it: RFC 8414 metadata at
// /.well-known/oauth-authorization-server. The document names where the browser approves a
// connection and where the app exchanges its code, so a client never guesses a path.
import { z } from 'zod';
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

export const OAUTH_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/.well-known/oauth-authorization-server',
    summary: 'Where a chat app sends a person to approve a connection, and exchanges its code.',
    action: null,
    answers: { 200: authorizationServer, 400: apiError },
  },
];
