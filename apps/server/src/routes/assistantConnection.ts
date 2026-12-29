// The person's own ChatGPT plan connection: read status, deposit the tokens a terminal obtained
// under a console approval, and disconnect with a confirmation from OpenAI. Tokens only travel
// from the terminal to the install, over HTTPS, and are sealed before they touch storage.
import { chatGptDeposit } from '@routly/contract';
import { type Context, Hono } from 'hono';
import { connectionStatus, depositConnection, disconnectConnection } from '../access/chatgpt.js';
import { limits } from '../config/limits.js';
import { currentOrg } from '../db/org.js';
import { callerIp } from '../infra/audit.js';
import { privateAddress } from '../infra/outbound.js';
import { loopbackHost } from '../infra/publicOrigin.js';
import { audited, bodyOf, signedIn, type Vars } from './kit.js';

export const assistantConnection = new Hono<Vars>();

const ELSEWHERE = { error: 'a key cannot use this route: speak MCP at /v1/mcp' };
const SUPPORT = { error: 'A support session cannot change the ChatGPT connection.' };
const INSECURE = { error: 'The ChatGPT connection must be deposited over HTTPS.' };

type Socket = { remoteAddress?: string; encrypted?: boolean };

/// A socket property whose getter threw. Unknown state is refused, never treated as absent.
const UNREADABLE = Symbol('unreadable');

function field(value: unknown, key: string): unknown {
  try {
    return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
  } catch {
    return UNREADABLE;
  }
}

/// The Node socket behind the request, null under app.request() in a test, or UNREADABLE when
/// an accessor threw: the caller must then refuse instead of trusting the URL.
function nodeSocket(c: Context): Socket | null | typeof UNREADABLE {
  let env: unknown;
  try {
    env = c.env;
  } catch {
    return UNREADABLE;
  }
  const incoming = field(env, 'incoming');
  if (incoming === UNREADABLE) return UNREADABLE;
  if (typeof incoming !== 'object' || incoming === null) return null;
  const socket = field(incoming, 'socket');
  if (socket === UNREADABLE) return UNREADABLE;
  if (typeof socket !== 'object' || socket === null) return null;
  const remoteAddress = field(socket, 'remoteAddress');
  const encrypted = field(socket, 'encrypted');
  if (remoteAddress === UNREADABLE || encrypted === UNREADABLE) return UNREADABLE;
  return {
    remoteAddress: typeof remoteAddress === 'string' ? remoteAddress : undefined,
    encrypted: typeof encrypted === 'boolean' ? encrypted : undefined,
  };
}

function loopbackPeer(ip: string): boolean {
  const plain = ip.replace(/^::ffff:/i, '');
  return plain === '::1' || plain.startsWith('127.');
}

/// The deposit carries live tokens, so it is refused unless this request arrived over TLS. The
/// socket decides, never the URL: an absolute request target or a forged Host cannot make a
/// plain-http connection look encrypted. X-Forwarded-Proto: https counts only when the install
/// trusts a proxy (FS_TRUSTED_PROXIES > 0) and the socket's peer is a loopback or private address
/// (a same-host or container-network proxy, never a direct public caller). A loopback development
/// host on a loopback peer is the one place plain http is accepted. With no socket, app.request()
/// in a test stands in as a loopback development host.
function secureTransport(c: Context): boolean {
  const socket = nodeSocket(c);
  if (socket === UNREADABLE) return false;
  if (!socket) return loopbackHost(new URL(c.req.url).host);
  if (socket.encrypted === true) return true;
  const peer = socket.remoteAddress ?? '';
  if (
    c.req.header('x-forwarded-proto') === 'https' &&
    limits.edge.trustedProxies > 0 &&
    privateAddress(peer)
  )
    return true;
  return loopbackHost(new URL(c.req.url).host) && loopbackPeer(peer);
}

assistantConnection.get('/', signedIn, async (c) => {
  if (c.get('actingFor')) return c.json(SUPPORT, 403);
  const me = c.get('user');
  if (!me) return c.json({ error: 'Sign in first.' }, 401);
  return c.json(await connectionStatus({ id: me.id, orgId: currentOrg() }));
});

assistantConnection.post('/', async (c) => {
  if (c.get('keyOffered')) return c.json(ELSEWHERE, 401);
  if (!secureTransport(c)) return c.json(INSECURE, 403);
  const parsed = chatGptDeposit.safeParse(await bodyOf<object>(c));
  if (!parsed.success) return c.json({ error: 'The deposit is incomplete or malformed.' }, 400);
  const done = await depositConnection(parsed.data, { ip: callerIp(c) });
  if (!done.ok) return c.json({ error: done.error }, done.status);
  return c.json(done.connection, 201);
});

assistantConnection.delete('/', signedIn, async (c) => {
  if (c.get('actingFor')) return c.json(SUPPORT, 403);
  const me = c.get('user');
  if (!me) return c.json({ error: 'Sign in first.' }, 401);
  const done = await disconnectConnection({ id: me.id, orgId: currentOrg() });
  if (!done.ok) return c.json({ error: done.error }, done.status);
  await audited(c, 'assistant.disconnect', me.id, { revoked: done.revoked });
  return c.json({ revoked: done.revoked }, 200);
});
