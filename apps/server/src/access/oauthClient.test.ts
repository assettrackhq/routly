// Pins what fetching a chat app's Client ID Metadata Document costs: an address a stranger chose is
// HTTPS only, every private range is refused after DNS has answered, a redirect is never followed,
// and a document only becomes a client when it names the same URL and sane redirect URIs.
import { expect, it, vi } from 'vitest';
import { limits } from '../config/limits.js';
import type { LookupFn } from '../infra/outbound.js';
import {
  clientIdProblem,
  type FetchDocument,
  fetchClientDocument,
  redirectUriProblem,
  resolveOAuthClient,
  type SendRequest,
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
  expect(redirectUriProblem('https://user:pw@chat.example.com/cb')).toContain('credentials');
  expect(redirectUriProblem('https://*.example.com/cb')).toContain('wildcard');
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

  const longName = await resolveOAuthClient(id, {
    fetch: ok(document(id, { client_name: 'a'.repeat(limits.oauthClient.nameChars + 1) })),
  });
  expect(longName).toEqual({ error: 'the metadata document names too long a client_name' });

  const secret = await resolveOAuthClient(id, {
    fetch: ok(document(id, { token_endpoint_auth_method: 'client_secret_basic' })),
  });
  expect(secret).toEqual({
    error: 'the metadata document names another token_endpoint_auth_method',
  });

  const publicClient = await resolveOAuthClient(id, {
    fetch: ok(document(id, { token_endpoint_auth_method: 'none' })),
  });
  expect(publicClient).toMatchObject({ client: { clientId: id } });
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

it('refuses a name whose answers mix a public and a private address', async () => {
  const id = 'https://rebinding.example.com/client.json';
  const resolve = ((_hostname, _options, callback) => {
    callback(
      null,
      [
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ] as never,
      4,
    );
  }) as LookupFn;
  const answer = await resolveOAuthClient(id, { resolve });
  expect(answer).toEqual({ error: 'the host resolves to a private address' });
});

it('whatever a failing fetch says is passed back as the error', async () => {
  const id = 'https://down.example.com/client.json';
  const answer = await resolveOAuthClient(id, {
    fetch: async () => ({ status: 0, refused: 'the metadata document took too long' }),
  });
  expect(answer).toEqual({ error: 'the metadata document took too long' });
});

type Listener = (...args: unknown[]) => void;

function fakeResponse(status: number, headers: Record<string, string> = {}) {
  const handlers = new Map<string, Listener>();
  const res = {
    statusCode: status,
    headers,
    resume: vi.fn(),
    destroy: vi.fn(),
    on(event: string, listener: Listener) {
      handlers.set(event, listener);
      return res;
    },
    emit(event: string, ...args: unknown[]) {
      handlers.get(event)?.(...args);
    },
  };
  return res;
}

function fakeSend(
  res?: ReturnType<typeof fakeResponse>,
  after?: (request: { fail: (error: Error) => void; signal: AbortSignal }) => void,
) {
  const state = {
    calls: 0,
    signal: undefined as AbortSignal | undefined,
    lookup: undefined as unknown,
  };
  const send = ((
    _url: string,
    options: { signal: AbortSignal; lookup?: unknown },
    onResponse: (res: unknown) => void,
  ) => {
    state.calls += 1;
    state.signal = options.signal;
    state.lookup = options.lookup;
    let onError: Listener = () => {};
    const req = {
      on(event: string, listener: Listener) {
        if (event === 'error') onError = listener;
        return req;
      },
      end() {
        if (res) onResponse(res as never);
        after?.({ fail: (error) => onError(error), signal: state.signal as AbortSignal });
      },
    };
    return req;
  }) as unknown as SendRequest;
  return { send, state };
}

const noDns = (() => {
  throw new Error('DNS must not be asked');
}) as unknown as LookupFn;

it('refuses a document whose declared length is over the byte ceiling', async () => {
  const res = fakeResponse(200, { 'content-length': String(limits.oauthClient.bytes + 1) });
  const { send } = fakeSend(res);
  const answer = await fetchClientDocument(
    'https://chat.example.com/client.json',
    limits.oauthClient.bytes,
    1000,
    noDns,
    send,
  );
  expect(answer).toEqual({ refused: 'the metadata document is too large' });
  expect(res.destroy).toHaveBeenCalled();
  expect(res.resume).not.toHaveBeenCalled();
});

it('destroys a body streaming past the byte ceiling and aborts the request behind it', async () => {
  const res = fakeResponse(200);
  const { send, state } = fakeSend(res, () =>
    res.emit('data', Buffer.alloc(limits.oauthClient.bytes + 1)),
  );
  const answer = await fetchClientDocument(
    'https://chat.example.com/client.json',
    limits.oauthClient.bytes,
    1000,
    noDns,
    send,
  );
  expect(answer).toEqual({ refused: 'the metadata document is too large' });
  expect(res.destroy).toHaveBeenCalled();
  expect(state.signal?.aborted).toBe(true);
});

it('gives up on a transport that never answers once the deadline passes', async () => {
  const { send, state } = fakeSend();
  const before = Date.now();
  const answer = await fetchClientDocument(
    'https://chat.example.com/client.json',
    limits.oauthClient.bytes,
    30,
    noDns,
    send,
  );
  expect(answer).toEqual({ refused: 'the metadata document took too long' });
  expect(Date.now() - before).toBeGreaterThanOrEqual(20);
  expect(state.signal).toBeInstanceOf(AbortSignal);
  expect(state.signal?.aborted).toBe(true);
});

it('reports the AbortError Node really emits when the deadline aborts the request', async () => {
  const { send } = fakeSend(undefined, ({ fail, signal }) => {
    signal.addEventListener('abort', () =>
      fail(
        Object.assign(new Error('This operation was aborted'), {
          name: 'AbortError',
          code: 'ABORT_ERR',
        }),
      ),
    );
  });
  const answer = await fetchClientDocument(
    'https://chat.example.com/client.json',
    limits.oauthClient.bytes,
    20,
    noDns,
    send,
  );
  expect(answer).toEqual({ refused: 'the metadata document took too long' });
});

it('reports a transport that fails for another reason as unreadable', async () => {
  const { send } = fakeSend(undefined, ({ fail }) => fail(new Error('socket hang up')));
  const answer = await fetchClientDocument(
    'https://chat.example.com/client.json',
    limits.oauthClient.bytes,
    1000,
    noDns,
    send,
  );
  expect(answer).toEqual({ refused: 'the metadata document could not be read' });
});

it('returns a 3xx as it is, without asking a second time, and destroys its body', async () => {
  const res = fakeResponse(302, { location: 'https://elsewhere.example.com/client.json' });
  const { send, state } = fakeSend(res);
  const answer = await fetchClientDocument(
    'https://chat.example.com/client.json',
    limits.oauthClient.bytes,
    1000,
    noDns,
    send,
  );
  expect(answer).toEqual({ status: 302 });
  expect(state.calls).toBe(1);
  expect(res.destroy).toHaveBeenCalled();
  expect(res.resume).not.toHaveBeenCalled();
  expect(state.signal?.aborted).toBe(true);
});

it('destroys a non-200 answer whose body never ends, without waiting for its deadline', async () => {
  const res = fakeResponse(404);
  const { send, state } = fakeSend(res);
  const before = Date.now();
  const answer = await fetchClientDocument(
    'https://chat.example.com/client.json',
    limits.oauthClient.bytes,
    60000,
    noDns,
    send,
  );
  expect(answer).toEqual({ status: 404 });
  expect(Date.now() - before).toBeLessThan(1000);
  expect(res.destroy).toHaveBeenCalled();
  expect(res.resume).not.toHaveBeenCalled();
  expect(state.signal?.aborted).toBe(true);
});

it('refuses a literal private address before the transport is asked', async () => {
  const { send, state } = fakeSend();
  const answer = await fetchClientDocument(
    'https://127.0.0.1/client.json',
    limits.oauthClient.bytes,
    1000,
    noDns,
    send,
  );
  expect(answer).toEqual({ refused: 'the host is a private address' });
  expect(state.calls).toBe(0);
});
