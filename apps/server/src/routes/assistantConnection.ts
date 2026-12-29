// The person's own ChatGPT plan connection: read status, deposit the tokens a terminal obtained
// under a console approval, and disconnect with a confirmation from OpenAI. Tokens only travel
// from the terminal to the install, over HTTPS, and are sealed before they touch storage.
import { chatGptDeposit } from '@routly/contract';
import { Hono } from 'hono';
import { connectionStatus, depositConnection, disconnectConnection } from '../access/chatgpt.js';
import { limits } from '../config/limits.js';
import { currentOrg } from '../db/org.js';
import { callerIp } from '../infra/audit.js';
import { loopbackHost } from '../infra/publicOrigin.js';
import { audited, bodyOf, signedIn, type Vars } from './kit.js';

export const assistantConnection = new Hono<Vars>();

const ELSEWHERE = { error: 'a key cannot use this route: speak MCP at /v1/mcp' };
const SUPPORT = { error: 'A support session cannot change the ChatGPT connection.' };
const INSECURE = { error: 'The ChatGPT connection must be deposited over HTTPS.' };

/// The deposit carries live tokens, so it is refused unless the request itself arrived over TLS,
/// as the connection reports it or as a terminating proxy forwarded it: a configured public
/// origin says where the install lives, not how this request travelled. X-Forwarded-Proto counts
/// only when FS_TRUSTED_PROXIES names at least one proxy in front of the server, the same gate
/// callerIp applies to X-Forwarded-For, so a direct plain-http caller cannot spoof the header. A
/// plain-http request is accepted only on a loopback development host.
function secureTransport(
  url: string,
  forwarded: string | undefined,
  trustedProxies: number,
): boolean {
  const asked = new URL(url);
  const scheme =
    trustedProxies > 0 && forwarded === 'https' ? 'https' : asked.protocol.replace(/:$/, '');
  if (scheme === 'https') return true;
  return scheme === 'http' && loopbackHost(asked.host);
}

assistantConnection.get('/', signedIn, async (c) => {
  if (c.get('actingFor')) return c.json(SUPPORT, 403);
  const me = c.get('user');
  if (!me) return c.json({ error: 'Sign in first.' }, 401);
  return c.json(await connectionStatus({ id: me.id, orgId: currentOrg() }));
});

assistantConnection.post('/', async (c) => {
  if (c.get('keyOffered')) return c.json(ELSEWHERE, 401);
  if (!secureTransport(c.req.url, c.req.header('x-forwarded-proto'), limits.edge.trustedProxies))
    return c.json(INSECURE, 403);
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
