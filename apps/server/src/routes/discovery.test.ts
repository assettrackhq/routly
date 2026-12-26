// What a client reads before it has any credential: the address the install is reached at. A
// public install names it with FS_PUBLIC_URL (pinned in discoveryConfigured.test.ts); without it
// only the loopback name a local run answers on is trusted, and every other Host is refused rather
// than echoed into an OAuth document.
import { expect, it } from 'vitest';

const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { publicOrigin } = await import('../infra/publicOrigin.js');

const app = buildApp(deps());

const PATHS = [
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/v1/mcp',
];

it('reads the scheme a proxy forwarded for the loopback address a local run answers on', async () => {
  const headers = { host: 'localhost:5181', 'x-forwarded-proto': 'https' };
  for (const path of PATHS) {
    const res = await app.request(path, { headers });
    expect(res.status, path).toBe(200);
    const doc = (await res.json()) as { resource: string; resource_documentation: string };
    expect(doc.resource, path).toBe('https://localhost:5181/v1/mcp');
    expect(doc.resource_documentation, path).toBe('https://localhost:5181/docs/agent-access');
  }

  const challenged = await app.request('/v1/mcp', { headers });
  expect(challenged.status).toBe(401);
  expect(challenged.headers.get('www-authenticate')).toContain(
    'https://localhost:5181/.well-known/oauth-protected-resource/v1/mcp',
  );
});

it('ignores a forwarded host a caller added beside the Host', async () => {
  const res = await app.request('/.well-known/oauth-protected-resource', {
    headers: {
      host: 'localhost:5181',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'collector.example.net',
    },
  });
  expect(res.status).toBe(200);
  const text = await res.text();
  expect(JSON.parse(text)).toMatchObject({ resource: 'https://localhost:5181/v1/mcp' });
  expect(text).not.toContain('collector.example.net');
});

it('refuses a Host the caller chose rather than echoing it', async () => {
  for (const path of PATHS) {
    for (const headers of [
      { host: 'evil.example.com', 'x-forwarded-proto': 'https' },
      { host: 'evil.example.com', 'x-forwarded-proto': 'http' },
      { host: 'fleet.example.com", "x": "y' },
    ]) {
      const res = await app.request(path, { headers });
      expect(res.status, `${path} ${JSON.stringify(headers)}`).toBe(400);
      const body = await res.text();
      expect(JSON.parse(body)).toHaveProperty('error');
      expect(body).not.toContain('evil.example.com');
      expect(body).not.toContain('fleet.example.com');
    }
  }

  const challenged = await app.request('/v1/mcp', {
    headers: { host: 'evil.example.com/path' },
  });
  expect(challenged.status).toBe(400);
  expect(challenged.headers.get('www-authenticate')).toBeNull();
  expect(await challenged.text()).not.toContain('evil.example.com');
});

it('reads the first scheme token a proxy forwards, whatever its case', () => {
  for (const forwarded of ['HTTPS', 'https, http']) {
    expect(
      publicOrigin(
        new Headers({ host: 'localhost:5181', 'x-forwarded-proto': forwarded }),
        'http://localhost:5181/',
        '',
      ),
      forwarded,
    ).toBe('https://localhost:5181');
  }
  expect(
    publicOrigin(
      new Headers({ host: 'localhost:5181', 'x-forwarded-proto': 'http' }),
      'https://x/',
      '',
    ),
  ).toBe('http://localhost:5181');
});

it('takes only a configured origin for a public host, and accepts plain http only on loopback', () => {
  const headers = new Headers({ host: 'fleet.example.com', 'x-forwarded-proto': 'https' });
  expect(publicOrigin(headers, 'http://fleet.example.com/', '')).toBeNull();
  expect(publicOrigin(headers, 'http://fleet.example.com/', 'https://fleet.example.com')).toBe(
    'https://fleet.example.com',
  );
  expect(publicOrigin(headers, 'http://fleet.example.com/', 'http://fleet.example.com')).toBeNull();
  expect(publicOrigin(new Headers({ host: 'localhost:5181' }), 'http://localhost:5181/', '')).toBe(
    'http://localhost:5181',
  );
  expect(
    publicOrigin(new Headers({ host: 'localhost:5181' }), 'https://x/', 'http://localhost:5181'),
  ).toBe('http://localhost:5181');
  expect(publicOrigin(new Headers({ host: 'bad/host' }), 'http://localhost/', '')).toBeNull();
  expect(
    publicOrigin(new Headers({ host: 'bad-host-.example.com' }), 'http://localhost/', ''),
  ).toBeNull();
  expect(publicOrigin(new Headers(), 'http://localhost/', '')).toBe('http://localhost');
  expect(
    publicOrigin(new Headers({ host: 'fleet.example.com' }), 'http://localhost/', ''),
  ).toBeNull();
});
