// Pins what a chat app discovers before it has a key: the authorization-server metadata names this
// install's public address (or the loopback one a local run answers on), S256 PKCE only, and the
// client_id metadata document as the one way it registers a client.
import { expect, it } from 'vitest';

const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const app = buildApp(deps());

const PATH = '/.well-known/oauth-authorization-server';
const LOCAL = { host: 'localhost:5181', 'x-forwarded-proto': 'https' };

it('names the authorization endpoints from the public address', async () => {
  const res = await app.request(PATH, { headers: LOCAL });
  expect(res.status).toBe(200);
  const doc = (await res.json()) as Record<string, unknown>;
  expect(doc).toMatchObject({
    issuer: 'https://localhost:5181',
    authorization_endpoint: 'https://localhost:5181/oauth/authorize',
    token_endpoint: 'https://localhost:5181/v1/oauth/token',
    revocation_endpoint: 'https://localhost:5181/v1/oauth/revoke',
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

it('publishes no issuer for a Host it was not configured to name', async () => {
  for (const headers of [
    { host: 'fleet.example.com', 'x-forwarded-proto': 'https' },
    { host: 'fleet.example.com', 'x-forwarded-proto': 'http' },
    { host: 'fleet.example.com", "issuer": "x' },
  ]) {
    const res = await app.request(PATH, { headers });
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(JSON.parse(text)).toHaveProperty('error');
    expect(text).not.toContain('fleet.example.com');
  }
});

it('is consistent with the protected-resource metadata and the keyless challenge', async () => {
  const server = (await (await app.request(PATH, { headers: LOCAL })).json()) as { issuer: string };
  const resource = (await (
    await app.request('/.well-known/oauth-protected-resource/v1/mcp', { headers: LOCAL })
  ).json()) as { authorization_servers: string[]; scopes_supported: string[] };
  expect(resource.authorization_servers).toEqual([server.issuer]);
  expect(resource.scopes_supported).toEqual(['read', 'write', 'offline_access']);

  const challenged = await app.request('/v1/mcp', { headers: LOCAL });
  expect(challenged.status).toBe(401);
  expect(challenged.headers.get('www-authenticate')).toContain(
    'https://localhost:5181/.well-known/oauth-protected-resource/v1/mcp',
  );
});
