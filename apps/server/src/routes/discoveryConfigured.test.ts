// A public install names its address with FS_PUBLIC_URL. Every discovery answer then carries that
// origin whatever Host or forwarded scheme the request arrived with, so a proxy that passes the
// caller's Host through cannot make the install publish somebody else's OAuth issuer.
import { expect, it } from 'vitest';

process.env.FS_PUBLIC_URL = 'https://fleet.example.com';

const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const app = buildApp(deps());

const HEADERS = [
  { host: 'attacker.example', 'x-forwarded-proto': 'http' },
  { host: 'attacker.example', 'x-forwarded-proto': 'https' },
  { host: 'fleet.example.com", "issuer": "x' },
  {},
];

it('answers the OAuth documents with the configured origin, whatever the request carries', async () => {
  for (const headers of HEADERS) {
    const resource = await app.request('/.well-known/oauth-protected-resource/v1/mcp', { headers });
    expect(resource.status).toBe(200);
    expect(await resource.json()).toMatchObject({
      resource: 'https://fleet.example.com/v1/mcp',
      authorization_servers: ['https://fleet.example.com'],
    });

    const server = await app.request('/.well-known/oauth-authorization-server', { headers });
    expect(server.status).toBe(200);
    expect(await server.json()).toMatchObject({
      issuer: 'https://fleet.example.com',
      authorization_endpoint: 'https://fleet.example.com/oauth/authorize',
      token_endpoint: 'https://fleet.example.com/v1/oauth/token',
    });

    const challenged = await app.request('/v1/mcp', { headers });
    expect(challenged.status).toBe(401);
    expect(challenged.headers.get('www-authenticate')).toContain(
      'https://fleet.example.com/.well-known/oauth-protected-resource/v1/mcp',
    );
    expect(await challenged.text()).not.toContain('attacker.example');
  }
});
