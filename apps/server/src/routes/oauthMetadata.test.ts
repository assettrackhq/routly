// Pins what a chat app discovers before it has a key: the authorization-server metadata names this
// install's public address, S256 PKCE only, and the client_id metadata document as the one way it
// registers a client.
import { expect, it } from 'vitest';

const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const app = buildApp(deps());

const PATH = '/.well-known/oauth-authorization-server';

it('names the authorization endpoints from the public address behind a TLS proxy', async () => {
  const res = await app.request(PATH, {
    headers: { host: 'fleet.example.com', 'x-forwarded-proto': 'https' },
  });
  expect(res.status).toBe(200);
  const doc = (await res.json()) as Record<string, unknown>;
  expect(doc).toMatchObject({
    issuer: 'https://fleet.example.com',
    authorization_endpoint: 'https://fleet.example.com/oauth/authorize',
    token_endpoint: 'https://fleet.example.com/v1/oauth/token',
    revocation_endpoint: 'https://fleet.example.com/v1/oauth/revoke',
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['read', 'write', 'offline_access'],
  });
  /// Nothing offers a flow the server does not run: no implicit or password grant, no `plain` PKCE.
  expect(JSON.stringify(doc)).not.toContain('plain');
  expect(JSON.stringify(doc)).not.toContain('implicit');
});

it('refuses a forged Host rather than echoing it into the document', async () => {
  const res = await app.request(PATH, {
    headers: { host: 'fleet.example.com", "issuer": "x' },
  });
  expect(res.status).toBe(400);
  const text = await res.text();
  expect(JSON.parse(text)).toHaveProperty('error');
  expect(text).not.toContain('fleet.example.com');
});

it('is consistent with the protected-resource metadata and the keyless challenge', async () => {
  const headers = { host: 'fleet.example.com', 'x-forwarded-proto': 'https' };
  const server = (await (await app.request(PATH, { headers })).json()) as { issuer: string };
  const resource = (await (
    await app.request('/.well-known/oauth-protected-resource/v1/mcp', { headers })
  ).json()) as { authorization_servers: string[]; scopes_supported: string[] };
  expect(resource.authorization_servers).toEqual([server.issuer]);
  expect(resource.scopes_supported).toEqual(['read', 'write', 'offline_access']);

  const challenged = await app.request('/v1/mcp', { headers });
  expect(challenged.status).toBe(401);
  expect(challenged.headers.get('www-authenticate')).toContain(
    'https://fleet.example.com/.well-known/oauth-protected-resource/v1/mcp',
  );
});
