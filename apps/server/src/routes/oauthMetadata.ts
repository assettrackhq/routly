// The authorization server's own metadata (RFC 8414): where a chat app sends the person to approve
// a connection, and where it exchanges the code. The endpoints are on this install and named from
// the public origin, so behind a TLS proxy the app is sent to the address a browser can reach.

import { OAUTH_SCOPES } from '@routly/contract';
import { Hono } from 'hono';
import { publicOrigin } from '../infra/publicOrigin.js';
import type { Vars } from './kit.js';

export const oauthMetadata = new Hono<Vars>();

const NO_ORIGIN = 'this install cannot name its public address: set FS_PUBLIC_URL';

const metadata = (origin: string) => ({
  issuer: origin,
  authorization_endpoint: `${origin}/oauth/authorize`,
  token_endpoint: `${origin}/v1/oauth/token`,
  revocation_endpoint: `${origin}/v1/oauth/revoke`,
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
  token_endpoint_auth_methods_supported: ['none'],
  scopes_supported: [...OAUTH_SCOPES],
});

/// A client with no key reads this before anything else, so it answers anyone and derives every
/// address from `publicOrigin`, the same source the protected-resource document uses.
oauthMetadata.get('/', (c) => {
  const origin = publicOrigin(c.req.raw.headers, c.req.url);
  if (!origin) return c.json({ error: NO_ORIGIN }, 400);
  return c.json(metadata(origin));
});
