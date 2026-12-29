// `routly chatgpt connect`: bring a person's own ChatGPT plan to the install they are signed in
// to. PKCE and the loopback listener happen on the person's computer, the approval happens in the
// console with the same device code `routly login` uses, and the tokens are deposited once over
// HTTPS under that approval. No token goes to the console, a log or a command line.
import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import {
  type ChatGptConnection,
  chatGptConnection,
  chatGptDepositSecret,
  deviceCode as deviceCodeSchema,
} from '@routly/contract';
import { SECOND_MS } from '../config/time.js';
import {
  authorizationUrl,
  CALLBACK_HOST,
  callbackOf,
  createPkce,
  exchangeCode,
  randomValue,
} from '../infra/chatgpt.js';
import { hasPlanScope } from '../infra/chatgptToken.js';
import type { Flags } from './fields.js';
import { installOf, installUrl } from './login.js';
import { agentOf, answer, EXIT, forMachine, note, openInBrowser, refuse, usage } from './output.js';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export class FlowError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly hint: string,
  ) {
    super(message);
  }
}

const again = (
  code: string,
  message: string,
  hint = 'Run `routly chatgpt connect` again.',
): FlowError => new FlowError(code, message, hint);

/// Tokens only travel over TLS, except to the loopback developer install FS_PUBLIC_URL allows.
export function secureInstall(base: string): boolean {
  const url = new URL(base);
  return url.protocol === 'https:' || LOOPBACK.has(url.hostname);
}

type CallbackWait = { result: Promise<string>; close: () => void; port: number };

function listen(deadline: number, now: () => number): Promise<CallbackWait> {
  let settle!: { resolve: (code: string) => void; reject: (error: Error) => void };
  const result = new Promise<string>((resolve, reject) => {
    settle = { resolve, reject };
  });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${CALLBACK_HOST}`);
    if (url.pathname !== '/callback') {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><title>Routly</title><p>You can close this window and return to the terminal.</p>',
    );
    const params = callbackOf(url.href);
    if (params.error) settle.reject(again('denied', `OpenAI refused the sign-in: ${params.error}`));
    else if (params.code && params.state && params.clientId) settle.resolve(url.search);
    else
      settle.reject(
        again('bad_callback', 'OpenAI did not return a code, state and issued client ID.'),
      );
  });
  return new Promise<CallbackWait>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, CALLBACK_HOST, () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('no loopback address'));
        return;
      }
      const timer = setTimeout(
        () => settle.reject(again('expired', 'The browser sign-in ran out.')),
        Math.max(0, deadline - now()),
      );
      timer.unref();
      resolve({
        result,
        port: address.port,
        close: () => {
          clearTimeout(timer);
          server.closeAllConnections();
          server.close();
        },
      });
    });
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const errorOf = (value: unknown): string | undefined => {
  if (!isRecord(value) || typeof value.error !== 'string') return undefined;
  return value.error;
};

async function postJson(
  fetcher: typeof fetch,
  url: string,
  body: unknown,
): Promise<{ status: number; data: unknown }> {
  const response = await fetcher(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json().catch(() => null) };
}

async function waitApproval(
  fetcher: typeof fetch,
  install: string,
  deviceCode: string,
  intervalMs: number,
  deadline: number,
  now: () => number,
  signal: AbortSignal,
): Promise<string> {
  let every = intervalMs;
  while (now() < deadline && !signal.aborted) {
    try {
      await wait(Math.min(every, Math.max(1, deadline - now())), undefined, { signal });
    } catch {
      throw again('cancelled', 'the sign-in ended early');
    }
    const got = await postJson(fetcher, `${install}/v1/device/token`, { deviceCode }).catch(
      () => null,
    );
    if (!got || got.status === 202) {
      if (got && isRecord(got.data) && typeof got.data.interval === 'number')
        every = got.data.interval * SECOND_MS;
      continue;
    }
    const approved = chatGptDepositSecret.safeParse(got.data);
    if (got.status === 200 && approved.success) return approved.data.deposit;
    throw again(
      got.status === 403 ? 'denied' : 'expired',
      errorOf(got.data) ?? 'the approval did not complete',
      'Run `routly chatgpt connect` again for a new code.',
    );
  }
  throw again(
    'expired',
    'nobody approved the code before it ran out',
    'Run `routly chatgpt connect` again for a new code.',
  );
}

export type ConnectOptions = {
  install: string;
  fetcher?: typeof fetch;
  now?: () => number;
  /// Called with the URLs the person has to open; a test uses it to drive the loopback callback.
  onPending?: (info: {
    userCode: string;
    verifyUrl: string;
    authorizeUrl: string;
  }) => void | Promise<void>;
};

export async function connectChatGpt(options: ConnectOptions): Promise<ChatGptConnection> {
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now;
  const { install } = options;
  const agent = agentOf();
  const client = `routly-cli on ${hostname()}${agent ? ` (${agent})` : ''}`;
  let started: { status: number; data: unknown };
  try {
    started = await postJson(fetcher, `${install}/v1/device`, { client, purpose: 'chatgpt' });
  } catch (error) {
    throw again(
      'unreachable',
      `could not reach ${install}: ${error instanceof Error ? error.message : String(error)}`,
      'Pass --url with the install, e.g. https://fleet.example.com, and check it answers.',
    );
  }
  if (started.status !== 201) {
    throw again(
      'refused',
      errorOf(started.data) ?? `answered ${started.status}`,
      'Check the install URL, then run `routly chatgpt connect` again.',
    );
  }
  const start = deviceCodeSchema.safeParse(started.data);
  if (!start.success)
    throw again(
      'refused',
      'the install answered something unexpected',
      'Check the install URL, then run `routly chatgpt connect` again.',
    );
  const { deviceCode, userCode, verifyPath, interval, expiresIn, hostId } = start.data;
  if (!hostId)
    throw again(
      'no_host',
      'this install did not name a host for the ChatGPT connection',
      'Connect from the install’s own address (a single-organisation install).',
    );
  const deadline = now() + expiresIn * SECOND_MS;
  const pkce = createPkce();
  const state = randomValue();
  const nonce = randomValue();
  const listener = await listen(deadline, now);
  const redirectUri = `http://${CALLBACK_HOST}:${listener.port}/callback`;
  const authorizeUrl = authorizationUrl({
    redirectUri,
    state,
    nonce,
    challenge: pkce.challenge,
    hostId,
  });
  /// Built from the URL this command was given, never from anything the server said about itself.
  const verifyUrl = `${install}${verifyPath}?code=${encodeURIComponent(userCode)}`;
  const stopped = new AbortController();
  /// A callback refusal can settle before the poll starts; keep it from surfacing as an unhandled
  /// rejection while the person is still reading the sign-in addresses.
  listener.result.catch(() => undefined);
  try {
    await options.onPending?.({ userCode, verifyUrl, authorizeUrl });
    const approval = waitApproval(
      fetcher,
      install,
      deviceCode,
      interval * SECOND_MS,
      deadline,
      now,
      stopped.signal,
    );
    /// Either side failing ends the whole attempt: stop the poll, close the listener and let the
    /// other settle, so a refused browser callback does not leave a poll running to the deadline.
    const [deposit, search] = await Promise.all([approval, listener.result]).catch((error) => {
      stopped.abort();
      throw error;
    });
    const query = new URLSearchParams(search);
    if (query.get('state') !== state)
      throw again('state_mismatch', 'The sign-in callback belongs to another attempt.');
    const code = query.get('code') ?? '';
    const clientId = query.get('client_id') ?? '';
    if (!code || !clientId || clientId === 'dynamic_agent_client')
      throw again('bad_callback', 'OpenAI did not return an issued client ID.');
    let tokens: Awaited<ReturnType<typeof exchangeCode>>;
    try {
      tokens = await exchangeCode(
        { clientId, code, verifier: pkce.verifier, redirectUri },
        fetcher,
      );
    } catch {
      throw again('exchange_failed', 'OpenAI did not issue tokens for the sign-in.');
    }
    if (!hasPlanScope(tokens.scope))
      throw again(
        'not_eligible',
        'This ChatGPT plan did not grant the assistant permission.',
        'Connect an eligible ChatGPT plan; no other provider is tried.',
      );
    const deposited = await postJson(fetcher, `${install}/v1/ask-panel/connection`, {
      deposit,
      clientId,
      hostId,
      nonce,
      idToken: tokens.idToken,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: Math.max(1, Math.floor(tokens.expiresIn)),
      scope: tokens.scope,
    });
    const connection = chatGptConnection.safeParse(deposited.data);
    if (deposited.status !== 201 || !connection.success)
      throw again(
        'deposit_refused',
        errorOf(deposited.data) ?? `the install answered ${deposited.status}`,
        'Run `routly chatgpt connect` again; nothing was stored.',
      );
    return connection.data;
  } finally {
    stopped.abort();
    listener.close();
  }
}

export async function chatgpt(words: string[], flags: Flags): Promise<void> {
  const machine = forMachine(flags.json === true);
  if (words[0] !== 'connect' || words.length > 1)
    usage(
      machine,
      'only `routly chatgpt connect` for now',
      'Run `routly chatgpt connect [--url <install>]`.',
    );
  if (flags.url === true)
    usage(machine, '--url needs a value', 'e.g. --url https://fleet.example.com');
  const install = typeof flags.url === 'string' ? installOf(flags.url) : installUrl();
  if (!secureInstall(install))
    refuse(
      machine,
      {
        error: `${install} is not an HTTPS address`,
        code: 'insecure',
        hint: 'Use the install’s https:// address; tokens are deposited only over HTTPS (a loopback install is the one exception).',
      },
      EXIT.usage,
    );
  try {
    const connected = await connectChatGpt({
      install,
      onPending: ({ userCode, verifyUrl, authorizeUrl }) => {
        if (machine) {
          process.stderr.write(
            `${JSON.stringify({ state: 'pending', userCode, verifyUrl, authorizeUrl })}\n`,
          );
          return;
        }
        note(`Approve the code ${userCode} at ${verifyUrl}`);
        note(`Then sign in to ChatGPT at ${authorizeUrl}`);
        openInBrowser(verifyUrl);
        openInBrowser(authorizeUrl);
      },
    });
    answer(machine, {
      url: install,
      connected: true,
      account: connected.account,
      workspace: connected.workspace,
      connectedAt: connected.connectedAt,
    });
  } catch (error) {
    if (!(error instanceof FlowError)) throw error;
    refuse(
      machine,
      { error: error.message, code: error.code, hint: error.hint },
      error.code === 'unreachable' ? EXIT.unreachable : EXIT.refused,
    );
  }
}
