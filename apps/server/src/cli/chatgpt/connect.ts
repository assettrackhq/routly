// The `routly chatgpt connect` flow: start the device handoff, open the browser on OpenAI's
// authorization page with PKCE and a loopback callback, exchange the code, and deposit the tokens
// once over the install's URL under the approval.
import { hostname } from 'node:os';
import {
  type ChatGptConnection,
  chatGptConnection,
  deviceCode as deviceCodeSchema,
} from '@routly/contract';
import { SECOND_MS } from '../../config/time.js';
import {
  authorizationUrl,
  CALLBACK_HOST,
  createPkce,
  exchangeCode,
  randomValue,
} from '../../infra/chatgpt.js';
import { hasPlanScope } from '../../infra/chatgptToken.js';
import { agentOf } from '../output.js';
import { again, approvalPage, errorOf, listen, postJson, waitApproval } from './flow.js';

/// A lost answer, a malformed answer or a timeout can all follow a committed write: the install
/// stores the credential before it replies, so the CLI must never claim nothing was stored.
const UNCONFIRMED_HINT =
  'The result is unconfirmed: check Account before running `routly chatgpt connect` again, and disconnect there if it shows connected.';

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
  /// Built from the URL this command was given, never from anything the server said about itself;
  /// the approval path must be root-relative and stay on the install's own origin, so a hostile
  /// install cannot redirect the browser to another host through what it answers. Checked before
  /// the callback listener opens, so a bad path leaves nothing bound.
  const verifyUrl = approvalPage(install, verifyPath, userCode);
  const listener = await listen(deadline, now);
  const redirectUri = `http://${CALLBACK_HOST}:${listener.port}/callback`;
  const authorizeUrl = authorizationUrl({
    redirectUri,
    state,
    nonce,
    challenge: pkce.challenge,
    hostId,
  });
  const stopped = new AbortController();
  /// The attempt's deadline stays effective after the callback arrives, bounding the token
  /// exchange and the deposit (including their response bodies) so a stalled request cannot keep
  /// the command and its loopback listener open past the device code's lifetime.
  const bounded = () =>
    AbortSignal.any([stopped.signal, AbortSignal.timeout(Math.max(1, deadline - now()))]);
  const expired = () =>
    again(
      'expired',
      'The browser sign-in ran out.',
      'Run `routly chatgpt connect` again for a new code.',
    );
  /// The callback is checked the moment it arrives: a wrong state or a malformed callback must
  /// end the attempt at once, not wait for the approval poll or the deadline.
  const callback = listener.result.then((search) => {
    const query = new URLSearchParams(search);
    if (query.get('state') !== state)
      throw again('state_mismatch', 'The sign-in callback belongs to another attempt.');
    const code = query.get('code') ?? '';
    const clientId = query.get('client_id') ?? '';
    if (!code || !clientId || clientId === 'dynamic_agent_client')
      throw again('bad_callback', 'OpenAI did not return an issued client ID.');
    return { code, clientId };
  });
  /// A callback refusal can settle before the poll starts; keep it from surfacing as an unhandled
  /// rejection while the person is still reading the sign-in addresses.
  callback.catch(() => undefined);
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
    const [deposit, { code, clientId }] = await Promise.all([approval, callback]).catch((error) => {
      stopped.abort();
      throw error;
    });
    const exchangeSignal = bounded();
    let tokens: Awaited<ReturnType<typeof exchangeCode>>;
    try {
      tokens = await exchangeCode(
        { clientId, code, verifier: pkce.verifier, redirectUri },
        fetcher,
        exchangeSignal,
      );
    } catch {
      if (exchangeSignal.aborted) throw expired();
      throw again('exchange_failed', 'OpenAI did not issue tokens for the sign-in.');
    }
    if (!hasPlanScope(tokens.scope))
      throw again(
        'not_eligible',
        'This ChatGPT plan did not grant the assistant permission.',
        'Connect an eligible ChatGPT plan; no other provider is tried.',
      );
    const depositSignal = bounded();
    let deposited: { status: number; data: unknown };
    try {
      deposited = await postJson(
        fetcher,
        `${install}/v1/ask-panel/connection`,
        {
          deposit,
          clientId,
          hostId,
          nonce,
          idToken: tokens.idToken,
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          expiresIn: Math.max(1, Math.floor(tokens.expiresIn)),
          scope: tokens.scope,
        },
        depositSignal,
      );
    } catch (error) {
      if (depositSignal.aborted)
        throw again('expired', 'The browser sign-in ran out.', UNCONFIRMED_HINT);
      throw again(
        'unreachable',
        `could not reach ${install} to deposit the connection: ${error instanceof Error ? error.message : String(error)}`,
        UNCONFIRMED_HINT,
      );
    }
    const connection = chatGptConnection.safeParse(deposited.data);
    if (deposited.status !== 201 || !connection.success)
      throw again(
        'deposit_refused',
        errorOf(deposited.data) ?? `the install answered ${deposited.status}`,
        UNCONFIRMED_HINT,
      );
    return connection.data;
  } finally {
    stopped.abort();
    listener.close();
  }
}
