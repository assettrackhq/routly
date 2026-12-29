// The pieces of `routly chatgpt connect` that touch the network or the loopback callback: the
// flow's own error, the loopback listener, the bounded approval poll, the redirect-free JSON post
// and the install-origin check on the approval address.
import { createServer } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { chatGptDepositSecret } from '@routly/contract';
import { SECOND_MS } from '../../config/time.js';
import { CALLBACK_HOST, callbackOf } from '../../infra/chatgpt.js';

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

export const again = (
  code: string,
  message: string,
  hint = 'Run `routly chatgpt connect` again.',
): FlowError => new FlowError(code, message, hint);

/// Tokens only travel over TLS, except to the loopback developer install FS_PUBLIC_URL allows.
export function secureInstall(base: string): boolean {
  const url = new URL(base);
  return url.protocol === 'https:' || LOOPBACK.has(url.hostname);
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const errorOf = (value: unknown): string | undefined => {
  if (!isRecord(value) || typeof value.error !== 'string') return undefined;
  return value.error;
};

/// No CLI request follows a redirect: a deposit carries live tokens and a one-time secret, and
/// a 307 would forward them to whatever host the redirect names.
export async function postJson(
  fetcher: typeof fetch,
  url: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<{ status: number; data: unknown }> {
  const response = await fetcher(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal,
  });
  /// A body read cut short by the caller's deadline must reject like the request did, not turn
  /// a stalled exchange into a malformed-but-complete answer.
  const data = await response.json().catch((error: unknown) => {
    if (signal?.aborted) throw error;
    return null;
  });
  return { status: response.status, data };
}

export type CallbackWait = { result: Promise<string>; close: () => void; port: number };

export function listen(deadline: number, now: () => number): Promise<CallbackWait> {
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

export async function waitApproval(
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
    /// Each poll is bounded by the attempt's remaining time, so a stalled request cannot keep
    /// the command pending after the deadline even when the browser callback already succeeded.
    const left = Math.max(1, deadline - now());
    const attempt = AbortSignal.any([signal, AbortSignal.timeout(left)]);
    const got = await postJson(
      fetcher,
      `${install}/v1/device/token`,
      { deviceCode },
      attempt,
    ).catch(() => null);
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

/// The approval page the CLI opens, kept on the install's own site: a path starting with `/`
/// that resolves to the install's origin, never `@host` or `//host`.
export function approvalPage(install: string, verifyPath: string, userCode: string): string {
  const base = new URL(install);
  if (!verifyPath.startsWith('/') || verifyPath.startsWith('//'))
    throw again(
      'bad_verify_path',
      'the install gave an approval address outside its own site',
      'Check the install URL, then run `routly chatgpt connect` again.',
    );
  const page = new URL(verifyPath, base);
  if (page.origin !== base.origin)
    throw again(
      'bad_verify_path',
      'the install gave an approval address outside its own site',
      'Check the install URL, then run `routly chatgpt connect` again.',
    );
  page.searchParams.set('code', userCode);
  return page.href;
}
