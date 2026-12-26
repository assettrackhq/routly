// Pins what fetching a chat app's Client ID Metadata Document costs: an address a stranger chose is
// HTTPS only, every private range is refused after DNS has answered, a redirect is never followed,
// and a document only becomes a client when it names the same URL and sane redirect URIs.
import { expect, it } from 'vitest';
import { limits } from '../config/limits.js';
import type { LookupFn } from '../infra/outbound.js';
import {
  clientIdProblem,
  type FetchDocument,
  redirectUriProblem,
  resolveOAuthClient,
} from './oauthClient.js';

const document = (clientId: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    client_id: clientId,
    client_name: 'Example Chat',
    redirect_uris: ['https://chat.example.com/callback'],
    ...extra,
  });

const ok =
  (body: string): FetchDocument =>
  async () => ({ status: 200, body });

it('refuses a client_id that is not an https URL without credentials or fragment', () => {
  expect(clientIdProblem('http://chat.example.com/client.json')).toContain('https');
  expect(clientIdProblem('https://user:pw@chat.example.com/client.json')).toContain('credentials');
  expect(clientIdProblem('https://chat.example.com/client.json#x')).toContain('fragment');
  expect(clientIdProblem('not a url')).toContain('not a URL');
  expect(clientIdProblem('https://chat.example.com/client.json')).toBeNull();
});

it('refuses a client_id on this host or in any private range before DNS is asked', () => {
  for (const host of [
    'localhost',
    '127.0.0.1',
    '169.254.169.254',
    '10.1.2.3',
    '192.168.0.10',
    '[::1]',
    '[fc00::1]',
    '[::ffff:127.0.0.1]',
  ]) {
    expect(clientIdProblem(`https://${host}/client.json`), host).toMatch(/private|this machine/);
  }
});

it('allows a redirect URI only over https or on the loopback address', () => {
  expect(redirectUriProblem('https://chat.example.com/cb')).toBeNull();
  expect(redirectUriProblem('http://127.0.0.1:8080/cb')).toBeNull();
  expect(redirectUriProblem('http://localhost:8080/cb')).toBeNull();
  expect(redirectUriProblem('http://chat.example.com/cb')).not.toBeNull();
  expect(redirectUriProblem('https://chat.example.com/cb#x')).toContain('fragment');
  expect(redirectUriProblem('http://127.0.0.1.evil.example/cb')).not.toBeNull();
});

it('reads the document once and caches it per organisation until the cache runs out', async () => {
  const id = 'https://cache.example.com/client.json';
  let fetches = 0;
  const fetch: FetchDocument = async () => {
    fetches += 1;
    return { status: 200, body: document(id) };
  };
  const start = new Date('2026-01-01T00:00:00Z');
  const first = await resolveOAuthClient(id, { now: start, fetch });
  expect(first).toEqual({
    client: {
      clientId: id,
      clientName: 'Example Chat',
      redirectUris: ['https://chat.example.com/callback'],
    },
  });

  const cached = await resolveOAuthClient(id, {
    now: new Date(start.getTime() + limits.oauthClient.cache - 1),
    fetch,
  });
  expect(cached).toEqual(first);
  expect(fetches).toBe(1);

  await resolveOAuthClient(id, {
    now: new Date(start.getTime() + limits.oauthClient.cache + 1),
    fetch,
  });
  expect(fetches).toBe(2);
});

it('refuses a document that names another client_id or no usable redirect_uris', async () => {
  const id = 'https://bad-doc.example.com/client.json';
  const mismatch = await resolveOAuthClient(id, {
    fetch: ok(document('https://other.example.com/client.json')),
  });
  expect(mismatch).toEqual({ error: 'the metadata document names another client_id' });

  const none = await resolveOAuthClient(id, { fetch: ok(document(id, { redirect_uris: [] })) });
  expect(none).toEqual({ error: 'the metadata document lists no redirect_uris' });

  const many = await resolveOAuthClient(id, {
    fetch: ok(
      document(id, {
        redirect_uris: Array.from(
          { length: limits.oauthClient.redirectUrisMost + 1 },
          (_, i) => `https://chat.example.com/cb${i}`,
        ),
      }),
    ),
  });
  expect(many).toEqual({ error: 'the metadata document lists too many redirect_uris' });

  const plain = await resolveOAuthClient(id, {
    fetch: ok(document(id, { redirect_uris: ['http://chat.example.com/cb'] })),
  });
  expect(plain).toEqual({
    error: 'a redirect URI must be https, or http on the loopback address',
  });

  const notJson = await resolveOAuthClient(id, { fetch: ok('<html>') });
  expect(notJson).toEqual({ error: 'the metadata document is not JSON' });

  const unnamed = await resolveOAuthClient(id, { fetch: ok(document(id, { client_name: ' ' })) });
  expect(unnamed).toEqual({ error: 'the metadata document names no client_name' });
});

it('reports a document that is not a 200, and never follows a redirect', async () => {
  const id = 'https://redirect.example.com/client.json';
  const seen: number[] = [];
  const fetch: FetchDocument = async () => {
    seen.push(302);
    return { status: 302 };
  };
  const answer = await resolveOAuthClient(id, { fetch });
  expect(answer).toEqual({ error: 'the metadata document answered 302' });
  expect(seen).toEqual([302]);
});

it('refuses a name that resolves to a private address without connecting to it', async () => {
  const id = 'https://collector.example.com/client.json';
  let asked = false;
  const resolve = ((hostname, options, callback) => {
    asked = hostname === 'collector.example.com' && options.all === true;
    callback(null, [{ address: '10.0.0.5', family: 4 }] as never, 4);
  }) as LookupFn;
  const answer = await resolveOAuthClient(id, { resolve });
  expect(asked).toBe(true);
  expect(answer).toEqual({ error: 'the host resolves to a private address' });
});

it('whatever a failing fetch says is passed back as the error', async () => {
  const id = 'https://down.example.com/client.json';
  const answer = await resolveOAuthClient(id, {
    fetch: async () => ({ status: 0, refused: 'the metadata document took too long' }),
  });
  expect(answer).toEqual({ error: 'the metadata document took too long' });
});
