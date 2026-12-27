// The MCP endpoint, and the card the Account page's API keys section draws beside it: a person's
// GET is told where to paste a key, an agent's POST speaks the protocol. The tools themselves live in mcp/.

import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { keyState, needsRole } from '../access/apikey.js';
import { noteCountry } from '../access/keyCountries.js';
import type { ResolvedOAuth } from '../access/oauthToken.js';
import { type RestrictionRefusal, restrictionRefusal } from '../access/restrictions.js';
import { limits } from '../config/limits.js';
import { callerAddress } from '../infra/audit.js';
import { countryOf } from '../infra/geoip.js';
import { HOST, publicOrigin } from '../infra/publicOrigin.js';
import {
  bearerChallenge,
  challengeError,
  clientName,
  type GrantCaller,
  WWW_AUTHENTICATE,
} from '../mcp/caller.js';
import { SERVED } from '../mcp/handlers.js';
import { createFleetMcpServer } from '../mcp/server.js';
import { logRequest, outcomesOf, refusal, whole } from './apiLog.js';
import type { Vars } from './kit.js';

/**
 * Where this install is reached, as the browser reached it: the Host it asked for, and nothing a
 * client can add beside it. `x-forwarded-host` is deliberately not read — a request that carries one
 * would have this server hand the person a config pointing somewhere else, and the person pastes a
 * key into that config. The scheme can come from the proxy, because it cannot name a destination.
 */
function endpointOf(c: Context): string {
  const asked = c.req.header('host') ?? '';
  const host = HOST.test(asked) ? asked : new URL(c.req.url).host;
  const forwarded = c.req.header('x-forwarded-proto');
  const proto =
    forwarded === 'https' || forwarded === 'http'
      ? forwarded
      : /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host)
        ? 'http'
        : 'https';
  return `${proto}://${host}/v1/mcp`;
}

/** Where this endpoint's protected resource metadata is published, from the one origin the OAuth
 * documents name; null when the install cannot name a public address and no challenge may point
 * anywhere a client could go. */
function addresses(c: Context): { origin: string; metadata: string } | null {
  const origin = publicOrigin(c.req.raw.headers, c.req.url);
  return origin
    ? { origin, metadata: `${origin}/.well-known/oauth-protected-resource/v1/mcp` }
    : null;
}

/// Why an OAuth bearer at `/v1/mcp` opened no grant, said the way RFC 6750 names the failure.
const INVALID_TOKEN: Record<'revoked' | 'expired' | 'unknown', string> = {
  revoked: "this app's connection was ended; reconnect it to continue",
  expired: 'this access token has expired; refresh it or reconnect the app',
  unknown: 'this access token is not known here',
};

export const mcp = new Hono<Vars>();

const NOT_FROM_HERE: Record<RestrictionRefusal, string> = {
  address_not_allowed: 'this API key does not work from this address',
  country_not_allowed: 'this API key does not work from this country',
};

/// Ahead of the body, so a caller outside a key's restrictions is refused before anything it sent is
/// read. A dead key is let past to be refused for what it is, and only a live key's use is noted.
mcp.use('/', async (c, next) => {
  const key = c.get('key');
  if (!key || keyState(key) !== 'live') return await next();
  const ip = callerAddress(c);
  const code = restrictionRefusal(key, ip);
  if (!code) {
    await noteCountry(key, countryOf(ip));
    return await next();
  }
  await logRequest(c, performance.now(), [refusal(whole(c), code)]);
  return c.json({ error: NOT_FROM_HERE[code] }, 403);
});

/**
 * An OAuth bearer is only good for the resource it was minted for (RFC 8707): a grant for another
 * address is not one this endpoint accepts, whatever stands behind it. A token that opened no live
 * grant is sent back to its authorization server with the challenge RFC 6750 asks for, before the
 * transport runs, so a revoked or expired token is an HTTP 401 and not a tool refusal.
 */
mcp.use('/', async (c, next) => {
  const unresolved = c.get('oauthUnresolved');
  const oauth = c.get('oauth');
  const where = addresses(c);
  if (where) c.set('oauthMetadata', where.metadata);
  if (!unresolved && !oauth) return await next();
  if (!where) {
    return c.json({ error: 'this install cannot name its public address: set FS_PUBLIC_URL' }, 400);
  }
  const refuseToken = (why: string) =>
    c.json({ error: why }, 401, {
      'WWW-Authenticate': bearerChallenge(where.metadata, {
        error: 'invalid_token',
        error_description: why,
      }),
    });
  if (unresolved) return refuseToken(INVALID_TOKEN[unresolved]);
  if (oauth!.grant.resource !== `${where.origin}/v1/mcp`) {
    return refuseToken('this access token was issued for another resource');
  }
  await next();
});

/**
 * The card: what the console needs to set a client up. A person gets it; an agent does not, because
 * an agent arrived here to speak the protocol and is handed to the transport instead.
 */
function cardFor(c: Context<Vars>) {
  const endpoint = endpointOf(c);
  return c.json({
    endpoint,
    /// Built by the JSON writer and not by hand: a host with a quote in it would otherwise end up
    /// pasted into somebody's client config as two settings.
    snippet: JSON.stringify(
      {
        mcpServers: {
          routly: { url: endpoint, headers: { authorization: 'Bearer fsk_…' } },
        },
      },
      null,
      2,
    ),
    /// Only the tools this endpoint really serves. A card listing one the server does not register
    /// would have somebody paste a key and then watch a client fail on a tool it was promised.
    tools: SERVED.map((tool) => ({
      name: tool.name,
      does: tool.does,
      needs: needsRole(tool.action),
    })),
  });
}

/**
 * Stateless: a transport and a server per request, so no session outlives the call that made it and
 * a key is captured once per request rather than held between them. The key resolved by the app's
 * one middleware is what the server answers for; `tools/list` still answers without one, which is
 * the whole reason the scope check sits on the tool call and not here.
 */
/// An OAuth grant as a caller: the person behind it, their role at this call, and the access the
/// person approved at consent.
const grantOf = (oauth: ResolvedOAuth): GrantCaller => ({
  id: oauth.grant.id,
  userId: oauth.user.id,
  access: oauth.grant.access,
  role: oauth.user.role,
  clientName: oauth.grant.clientName,
});

/// The Bearer challenge a refused tool result carried in `_meta["mcp/www_authenticate"]`, if any.
function challengeIn(answered: unknown): string | null {
  for (const one of [answered].flat()) {
    const meta = (one as { result?: { _meta?: Record<string, unknown> } })?.result?._meta;
    const listed = meta?.[WWW_AUTHENTICATE];
    if (Array.isArray(listed) && typeof listed[0] === 'string') return listed[0];
  }
  return null;
}

async function speakMcp(c: Context<Vars>): Promise<Response> {
  const started = performance.now();
  const key = c.get('key');
  const oauth = c.get('oauth') ?? null;
  /// Parsed here to bound a batch and to log each message; a body that does not parse is left for
  /// the transport to refuse in its own words.
  const sent: unknown =
    c.req.method === 'POST'
      ? await c.req.raw
          .clone()
          .json()
          .catch(() => undefined)
      : undefined;
  if (Array.isArray(sent) && sent.length > limits.api.batch) {
    await logRequest(c, started, [refusal(whole(c), 'batch_too_large')]);
    return refuse(c, 400, -32600, `a batch holds at most ${limits.api.batch} messages`);
  }
  /// `x-routly-client` is what the CLI sends, naming itself and the agent driving it; any other
  /// client is known by its user agent.
  const server = createFleetMcpServer({
    key,
    grant: oauth ? grantOf(oauth) : null,
    unresolved: key || oauth ? null : (c.get('unresolved') ?? null),
    client: clientName(c.req.header('x-routly-client') ?? c.req.header('user-agent')),
    metadata: c.get('oauthMetadata') ?? null,
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  /// Nothing is resumable and nothing is streamed back later, so the pair is finished with the
  /// response, or with the throw: left open, each request would leak a server.
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(c.req.raw, { parsedBody: sent });
    if (response.status >= 400) {
      const code = response.status >= 500 ? 'internal' : 'bad_request';
      const result = response.status >= 500 ? 'error' : 'refused';
      await logRequest(c, started, [{ name: whole(c), result, code }]);
    } else if (sent !== undefined && response.status === 200) {
      const body: unknown = await response.clone().json();
      await logRequest(c, started, outcomesOf(sent, body));
      /// RFC 6750: a single call with a token too narrow is refused with 403 `insufficient_scope`;
      /// one with no credential, or an unusable token, is a 401, and the tool result keeps the
      /// same challenge in `_meta` for clients that read the body rather than the header. A batch
      /// stays 200: the contract describes 401/403 as one ApiError or one JSON-RPC reply, not an
      /// array, and a client that treats the status as the whole request's failure would discard
      /// a sibling message that succeeded. Each challenged message still carries its own `_meta`.
      const challenge = challengeIn(body);
      if (challenge !== null && !Array.isArray(sent)) {
        return new Response(JSON.stringify(body), {
          status: challengeError(challenge) === 'insufficient_scope' ? 403 : 401,
          headers: { 'content-type': 'application/json', 'WWW-Authenticate': challenge },
        });
      }
    }
    return response;
  } catch (err) {
    await logRequest(c, started, [{ name: whole(c), result: 'error', code: 'internal' }]);
    throw err;
  } finally {
    await server.close();
  }
}

/// A refusal in the transport's shape, for the checks made before it is reached.
const refuse = (c: Context<Vars>, status: 400 | 413, code: number, message: string) =>
  c.json({ jsonrpc: '2.0', error: { code, message }, id: null }, status);

const bounded = bodyLimit({
  maxSize: limits.api.body,
  onError: async (c: Context<Vars>) => {
    await logRequest(c, performance.now(), [refusal(whole(c), 'body_too_large')]);
    return refuse(c, 413, -32000, `a request body is at most ${limits.api.body} bytes`);
  },
});

mcp.post('/', bounded, speakMcp);
mcp.delete('/', speakMcp);

/// A browser asking is the console drawing its card; anything else asking is a client opening the
/// stream the stateless transport does not keep, and is told so by the transport itself.
mcp.get('/', async (c) => {
  if (c.get('user')) return cardFor(c);
  if (c.get('key') || c.get('oauth')) return await speakMcp(c);
  /// The challenge RFC 9728 asks for, so a client that arrived with nothing is pointed at the
  /// metadata rather than left to guess which header this endpoint wants.
  const where = addresses(c);
  if (!where) {
    return c.json({ error: 'this install cannot name its public address: set FS_PUBLIC_URL' }, 400);
  }
  return c.json({ error: 'sign in' }, 401, {
    'WWW-Authenticate': `Bearer resource_metadata="${where.metadata}"`,
  });
});
