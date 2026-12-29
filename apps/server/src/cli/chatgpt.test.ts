// `routly chatgpt connect` against a stand-in install and OpenAI: PKCE in the authorize URL, the
// code coming back to a 127.0.0.1 listener, tokens exchanged and deposited once over HTTPS.
import { createHash } from 'node:crypto';
import type { ChatGptConnection } from '@routly/contract';
import { expect, it } from 'vitest';
import { connectChatGpt, type FlowError, secureInstall } from './chatgpt/index.js';

const AUTH = 'https://auth.openai.com';
const INSTALL = 'https://fleet.example.com';
const PLAN = 'chatgpt.tokens.use.direct';
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN}`;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const href = (input: string | URL | Request) =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
const connection: ChatGptConnection = {
  connected: true,
  account: 'ana@example.com',
  workspace: 'ws-ana',
  model: 'gpt-4.1',
  connectedAt: '2026-12-29T09:00:00.000Z',
  usageUrl: 'https://chatgpt.com/settings/usage',
  canConnect: true,
};
const started = {
  deviceCode: 'dev-code',
  userCode: 'BCDF-GHJK',
  verifyPath: '/device',
  interval: 0,
  expiresIn: 60,
  hostId: 'routly-host-1',
};

it('deposits tokens only over HTTPS, with loopback for development', () => {
  expect(secureInstall('https://fleet.example.com')).toBe(true);
  expect(secureInstall('http://localhost:5181')).toBe(true);
  expect(secureInstall('http://127.0.0.1:5181')).toBe(true);
  expect(secureInstall('http://fleet.example.com')).toBe(false);
  expect(secureInstall('http://10.0.0.5:5181')).toBe(false);
  expect(secureInstall('ftp://fleet.example.com')).toBe(false);
});

it('connects through loopback PKCE, exchanges the code and deposits once over HTTPS', async () => {
  const seen: { url: string; init?: RequestInit }[] = [];
  const recorded: { challenge: string; state: string; nonce: string; redirect: string } = {
    challenge: '',
    state: '',
    nonce: '',
    redirect: '',
  };
  const fetcher: typeof fetch = async (input, init) => {
    const url = href(input);
    seen.push({ url, init });
    if (url === `${INSTALL}/v1/device`) {
      expect(init?.method).toBe('POST');
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({ purpose: 'chatgpt' });
      expect(String(body.client)).toContain('routly-cli on');
      return json(started, 201);
    }
    if (url === `${INSTALL}/v1/device/token`) {
      expect(JSON.parse(String(init?.body))).toEqual({ deviceCode: 'dev-code' });
      return json({ state: 'approved', deposit: 'deposit-secret-1' }, 200);
    }
    if (url === `${AUTH}/api/accounts/oauth/token`) {
      const form = new URLSearchParams(String(init?.body));
      expect(form.get('grant_type')).toBe('authorization_code');
      expect(form.get('client_id')).toBe('oaiapp_client_1');
      expect(form.get('code')).toBe('auth-code-1');
      expect(form.get('redirect_uri')).toBe(recorded.redirect);
      expect(form.get('resource')).toBe('https://api.openai.com/v1');
      const verifier = form.get('code_verifier') ?? '';
      expect(verifier.length).toBeGreaterThan(20);
      expect(createHash('sha256').update(verifier).digest('base64url')).toBe(recorded.challenge);
      return json({
        access_token: 'at-1',
        refresh_token: 'rt-1',
        id_token: 'id-1',
        expires_in: 3600,
        scope: SCOPES,
      });
    }
    if (url === `${INSTALL}/v1/ask-panel/connection`) {
      expect(init?.method).toBe('POST');
      expect(init?.redirect).toBe('error');
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        deposit: 'deposit-secret-1',
        clientId: 'oaiapp_client_1',
        hostId: 'routly-host-1',
        nonce: recorded.nonce,
        idToken: 'id-1',
        accessToken: 'at-1',
        refreshToken: 'rt-1',
        expiresIn: 3600,
        scope: SCOPES,
      });
      return json(connection, 201);
    }
    throw new Error(`unexpected request ${url}`);
  };
  const result = await connectChatGpt({
    install: INSTALL,
    fetcher,
    onPending: async ({ userCode, verifyUrl, authorizeUrl }) => {
      expect(userCode).toBe('BCDF-GHJK');
      expect(verifyUrl).toBe(`${INSTALL}/device?code=BCDF-GHJK`);
      const authorize = new URL(authorizeUrl);
      expect(`${authorize.origin}${authorize.pathname}`).toBe(`${AUTH}/api/accounts/authorize`);
      expect(authorize.searchParams.get('client_id')).toBe('dynamic_agent_client');
      expect(authorize.searchParams.get('agent_name_hint')).toBe('Routly');
      expect(authorize.searchParams.get('response_type')).toBe('code');
      expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
      expect(authorize.searchParams.get('resource')).toBe('https://api.openai.com/v1');
      expect(authorize.searchParams.get('ext_agent_host_id')).toBe('routly-host-1');
      expect(authorize.searchParams.get('scope')).toContain(PLAN);
      recorded.challenge = authorize.searchParams.get('code_challenge') ?? '';
      recorded.state = authorize.searchParams.get('state') ?? '';
      recorded.nonce = authorize.searchParams.get('nonce') ?? '';
      recorded.redirect = authorize.searchParams.get('redirect_uri') ?? '';
      expect(recorded.challenge).not.toBe('');
      expect(recorded.state).not.toBe('');
      expect(recorded.nonce).not.toBe('');
      const redirect = new URL(recorded.redirect);
      expect(redirect.hostname).toBe('127.0.0.1');
      expect(redirect.pathname).toBe('/callback');
      expect(redirect.protocol).toBe('http:');
      const callback = await fetch(
        `${recorded.redirect}?code=auth-code-1&state=${encodeURIComponent(recorded.state)}&client_id=oaiapp_client_1`,
      );
      expect(callback.status).toBe(200);
      expect(await callback.text()).toContain('close this window');
    },
  });
  expect(result).toEqual(connection);
  expect(seen.filter((one) => one.url.endsWith('/v1/ask-panel/connection'))).toHaveLength(1);
  expect(seen.some((one) => /at-1|rt-1|id-1/.test(one.url))).toBe(false);
  expect(seen.filter((one) => one.url === `${INSTALL}/v1/device/token`)).toHaveLength(1);
});

it('refuses a callback from another attempt and never exchanges or deposits', async () => {
  let exchanged = 0;
  let deposited = 0;
  const fetcher: typeof fetch = async (input) => {
    const url = href(input);
    if (url === `${INSTALL}/v1/device`) return json(started, 201);
    if (url === `${INSTALL}/v1/device/token`)
      return json({ state: 'approved', deposit: 'deposit-secret- 1' }, 200);
    if (url === `${AUTH}/api/accounts/oauth/token`) {
      exchanged += 1;
      return json({}, 500);
    }
    if (url === `${INSTALL}/v1/ask-panel/connection`) {
      deposited += 1;
      return json({}, 500);
    }
    throw new Error(`unexpected ${url}`);
  };
  await expect(
    connectChatGpt({
      install: INSTALL,
      fetcher,
      onPending: async ({ authorizeUrl }) => {
        const redirect = new URL(authorizeUrl).searchParams.get('redirect_uri') ?? '';
        const response = await fetch(
          `${redirect}?code=auth-code&state=someone-elses-state&client_id=oaiapp_client_1`,
        );
        expect(response.status).toBe(200);
      },
    }),
  ).rejects.toMatchObject({ code: 'state_mismatch' } satisfies Partial<FlowError>);
  expect(exchanged).toBe(0);
  expect(deposited).toBe(0);
});

it('refuses a plan that did not grant the assistant scope, before depositing', async () => {
  let deposited = 0;
  const fetcher: typeof fetch = async (input) => {
    const url = href(input);
    if (url === `${INSTALL}/v1/device`) return json(started, 201);
    if (url === `${INSTALL}/v1/device/token`)
      return json({ state: 'approved', deposit: 'deposit-secret-2' }, 200);
    if (url === `${AUTH}/api/accounts/oauth/token`)
      return json({
        access_token: 'at-1',
        refresh_token: 'rt-1',
        id_token: 'id-1',
        expires_in: 3600,
        scope: 'openid profile email',
      });
    if (url === `${INSTALL}/v1/ask-panel/connection`) {
      deposited += 1;
      return json({}, 500);
    }
    throw new Error(`unexpected ${url}`);
  };
  await expect(
    connectChatGpt({
      install: INSTALL,
      fetcher,
      onPending: async ({ authorizeUrl }) => {
        const authorize = new URL(authorizeUrl);
        const redirect = authorize.searchParams.get('redirect_uri') ?? '';
        const state = authorize.searchParams.get('state') ?? '';
        await fetch(
          `${redirect}?code=auth-code&state=${encodeURIComponent(state)}&client_id=oaiapp_client_1`,
        );
      },
    }),
  ).rejects.toMatchObject({ code: 'not_eligible' } satisfies Partial<FlowError>);
  expect(deposited).toBe(0);
});

it('reports an unreachable install, a refused install and a missing host', async () => {
  await expect(
    connectChatGpt({
      install: INSTALL,
      fetcher: async () => {
        throw new TypeError('connection refused');
      },
    }),
  ).rejects.toMatchObject({ code: 'unreachable' } satisfies Partial<FlowError>);

  await expect(
    connectChatGpt({
      install: INSTALL,
      fetcher: async () => json({ error: 'this install serves several organisations' }, 400),
    }),
  ).rejects.toMatchObject({
    code: 'refused',
    message: expect.stringContaining('several organisations'),
  } satisfies Partial<FlowError>);

  await expect(
    connectChatGpt({
      install: INSTALL,
      fetcher: async () => json({ ...started, hostId: undefined }, 201),
    }),
  ).rejects.toMatchObject({ code: 'no_host' } satisfies Partial<FlowError>);
});

it('refuses an approval address outside the install origin before opening a listener', async () => {
  for (const verifyPath of [
    '@unrelated.example.test/device',
    '//unrelated.example.test/device',
    'https://unrelated.example.test/device',
  ]) {
    const seen: string[] = [];
    const fetcher: typeof fetch = async (input) => {
      const url = href(input);
      seen.push(url);
      if (url === `${INSTALL}/v1/device`) return json({ ...started, verifyPath }, 201);
      throw new Error(`unexpected ${url}`);
    };
    await expect(connectChatGpt({ install: INSTALL, fetcher })).rejects.toMatchObject({
      code: 'bad_verify_path',
    } satisfies Partial<FlowError>);
    expect(seen).toEqual([`${INSTALL}/v1/device`]);
  }
});

it('refuses a deposit redirect without following it', async () => {
  let deposits = 0;
  const fetcher: typeof fetch = async (input, init) => {
    const url = href(input);
    if (url === `${INSTALL}/v1/device`) return json(started, 201);
    if (url === `${INSTALL}/v1/device/token`)
      return json({ state: 'approved', deposit: 'deposit-secret-4' }, 200);
    if (url === `${AUTH}/api/accounts/oauth/token`)
      return json({
        access_token: 'at-1',
        refresh_token: 'rt-1',
        id_token: 'id-1',
        expires_in: 3600,
        scope: SCOPES,
      });
    if (url === `${INSTALL}/v1/ask-panel/connection`) {
      deposits += 1;
      expect(init?.redirect).toBe('error');
      throw new TypeError('redirect mode is not error');
    }
    throw new Error(`unexpected ${url}`);
  };
  await expect(
    connectChatGpt({
      install: INSTALL,
      fetcher,
      onPending: async ({ authorizeUrl }) => {
        const redirect = new URL(authorizeUrl).searchParams.get('redirect_uri') ?? '';
        const state = new URL(authorizeUrl).searchParams.get('state') ?? '';
        await fetch(
          `${redirect}?code=auth-code&state=${encodeURIComponent(state)}&client_id=oaiapp_client_1`,
        );
      },
    }),
  ).rejects.toMatchObject({
    code: 'unreachable',
    message: expect.stringContaining('deposit the connection'),
  } satisfies Partial<FlowError>);
  expect(deposits).toBe(1);
});

it('rejects a callback with the wrong state at once while approval is still pending', async () => {
  const fetcher: typeof fetch = async (input) => {
    const url = href(input);
    if (url === `${INSTALL}/v1/device`) return json(started, 201);
    if (url === `${INSTALL}/v1/device/token`) return json({ state: 'pending' }, 202);
    throw new Error(`unexpected ${url}`);
  };
  const began = Date.now();
  await expect(
    connectChatGpt({
      install: INSTALL,
      fetcher,
      onPending: async ({ authorizeUrl }) => {
        const redirect = new URL(authorizeUrl).searchParams.get('redirect_uri') ?? '';
        await fetch(
          `${redirect}?code=auth-code&state=someone-elses-state&client_id=oaiapp_client_1`,
        );
      },
    }),
  ).rejects.toMatchObject({ code: 'state_mismatch' } satisfies Partial<FlowError>);
  expect(Date.now() - began).toBeLessThan(2_000);
});

/// A fetch that never answers until the caller's signal aborts it, like a stalled server.
const stalled = (init?: RequestInit) =>
  new Promise<never>((_, reject) => {
    const abort = () => reject(new DOMException('aborted', 'AbortError'));
    if (init?.signal?.aborted) abort();
    else init?.signal?.addEventListener('abort', abort);
  });
/// A fetch whose headers arrive but whose body never ends until the caller's signal aborts.
const stalledBody = (init?: RequestInit) => {
  const signal = init?.signal;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const abort = () => controller.error(new DOMException('aborted', 'AbortError'));
      if (signal?.aborted) abort();
      else signal?.addEventListener('abort', abort);
    },
  });
  return Promise.resolve(
    new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } }),
  );
};

it('ends a stalled token exchange or deposit at the deadline and closes the listener', async () => {
  for (const stallAt of ['exchange', 'exchange-body', 'deposit', 'deposit-body'] as const) {
    const base = { ...started, expiresIn: 1 };
    let port = 0;
    const fetcher: typeof fetch = async (input, init) => {
      const url = href(input);
      if (url === `${INSTALL}/v1/device`) return json(base, 201);
      if (url === `${INSTALL}/v1/device/token`)
        return json({ state: 'approved', deposit: 'deposit-secret-5' }, 200);
      if (url === `${AUTH}/api/accounts/oauth/token`) {
        if (stallAt === 'exchange') return stalled(init);
        if (stallAt === 'exchange-body') return stalledBody(init);
        return json({
          access_token: 'at-1',
          refresh_token: 'rt-1',
          id_token: 'id-1',
          expires_in: 3600,
          scope: SCOPES,
        });
      }
      if (url === `${INSTALL}/v1/ask-panel/connection`) {
        if (stallAt === 'deposit-body') return stalledBody(init);
        return stalled(init);
      }
      throw new Error(`unexpected ${url}`);
    };
    const began = Date.now();
    await expect(
      connectChatGpt({
        install: INSTALL,
        fetcher,
        onPending: async ({ authorizeUrl }) => {
          const authorize = new URL(authorizeUrl);
          const redirect = authorize.searchParams.get('redirect_uri') ?? '';
          const state = authorize.searchParams.get('state') ?? '';
          port = Number(new URL(redirect).port);
          await fetch(
            `${redirect}?code=auth-code&state=${encodeURIComponent(state)}&client_id=oaiapp_client_1`,
          );
        },
      }),
    ).rejects.toMatchObject({
      code: 'expired',
      hint: stallAt.startsWith('deposit')
        ? expect.stringMatching(/unconfirmed/)
        : expect.any(String),
    } satisfies Partial<FlowError>);
    expect(Date.now() - began, stallAt).toBeLessThan(4_000);
    await expect(fetch(`http://127.0.0.1:${port}/callback`), stallAt).rejects.toThrow();
  }
});

it('reports an unconfirmed deposit when the install answer is lost or malformed', async () => {
  for (const outcome of ['lost', 'malformed'] as const) {
    const fetcher: typeof fetch = async (input) => {
      const url = href(input);
      if (url === `${INSTALL}/v1/device`) return json(started, 201);
      if (url === `${INSTALL}/v1/device/token`)
        return json({ state: 'approved', deposit: 'deposit-secret-6' }, 200);
      if (url === `${AUTH}/api/accounts/oauth/token`)
        return json({
          access_token: 'at-1',
          refresh_token: 'rt-1',
          id_token: 'id-1',
          expires_in: 3600,
          scope: SCOPES,
        });
      if (url === `${INSTALL}/v1/ask-panel/connection`) {
        if (outcome === 'lost') throw new TypeError('socket hang up');
        return json({ connected: true }, 201);
      }
      throw new Error(`unexpected ${url}`);
    };
    await expect(
      connectChatGpt({
        install: INSTALL,
        fetcher,
        onPending: async ({ authorizeUrl }) => {
          const authorize = new URL(authorizeUrl);
          const redirect = authorize.searchParams.get('redirect_uri') ?? '';
          const state = authorize.searchParams.get('state') ?? '';
          await fetch(
            `${redirect}?code=auth-code&state=${encodeURIComponent(state)}&client_id=oaiapp_client_1`,
          );
        },
      }),
    ).rejects.toMatchObject({
      code: outcome === 'lost' ? 'unreachable' : 'deposit_refused',
      hint: expect.stringMatching(/unconfirmed.*Account/),
    } satisfies Partial<FlowError>);
  }
});

it('reports a browser refusal from OpenAI', async () => {
  const fetcher: typeof fetch = async (input) => {
    const url = href(input);
    if (url === `${INSTALL}/v1/device`) return json(started, 201);
    if (url === `${INSTALL}/v1/device/token`)
      return json({ state: 'approved', deposit: 'deposit-secret-3' }, 200);
    throw new Error(`unexpected ${url}`);
  };
  await expect(
    connectChatGpt({
      install: INSTALL,
      fetcher,
      onPending: async ({ authorizeUrl }) => {
        const redirect = new URL(authorizeUrl).searchParams.get('redirect_uri') ?? '';
        await fetch(`${redirect}?error=access_denied`);
      },
    }),
  ).rejects.toMatchObject({
    code: 'denied',
    message: expect.stringContaining('access_denied'),
  } satisfies Partial<FlowError>);
});
