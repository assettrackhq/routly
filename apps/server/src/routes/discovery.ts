// What a client finds before it has a key: the protected-resource metadata of RFC 9728, naming this
// endpoint, the OAuth scopes a grant may carry and the authorization server on this same install
// that issues them (RFC 8414 metadata at /.well-known/oauth-authorization-server).

import { OAUTH_SCOPES } from '@routly/contract';
import { Hono } from 'hono';
import { publicOrigin } from '../infra/publicOrigin.js';
import type { Vars } from './kit.js';

export const discovery = new Hono<Vars>();

/// The MCP authorization spec asks a client to read this before it guesses, and a client that reads
/// it learns where the person signs in, that the credential goes in the Authorization header, and
/// which scopes a grant can be asked for.
const document = (origin: string) => ({
  resource: `${origin}/v1/mcp`,
  scopes_supported: [...OAUTH_SCOPES],
  bearer_methods_supported: ['header'],
  resource_name: 'Routly',
  resource_documentation: `${origin}/docs/agent-access`,
  authorization_servers: [origin],
});

/// Both spellings RFC 9728 allows for a resource that has a path: the bare well-known name, and the
/// name with the resource's path appended. A client may ask for either.
const NO_ORIGIN = 'this install cannot name its public address: set FS_PUBLIC_URL';

for (const path of ['/', '/v1/mcp']) {
  discovery.get(path, (c) => {
    const origin = publicOrigin(c.req.raw.headers, c.req.url);
    if (!origin) return c.json({ error: NO_ORIGIN }, 400);
    return c.json(document(origin));
  });
}
