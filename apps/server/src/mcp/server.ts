// The MCP server itself: the tools from the catalog, the two resources, and the scope check in
// front of every call. A factory and not an endpoint, so HTTP and stdio get the same server.
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ALL, owingNothing, writeTurn } from '../adapters/engine/index.js';
import { atomically } from '../domain/core/index.js';
import { findCard, card as toCard } from '../domain/events/index.js';
import { listUnits, unitAnswer } from '../domain/fleet/index.js';
import { installZone } from '../domain/settings/index.js';
import { failed } from '../infra/log.js';
import { VERSION } from '../infra/version.js';
import { deps } from '../ports/index.js';
import {
  assistantAllowed,
  assistantProposes,
  audited,
  type Caller,
  clientName,
  guard,
  isAgent,
} from './caller.js';
import { HANDLERS, SERVED } from './handlers.js';
import { INSTRUCTIONS } from './instructions.js';
import type { ToolShape } from './shapes.js';
import { answerFor, inputFor, measurementFor, resourceFor } from './units.js';
import { type Answer, fail, REFUSED_MARK, scrub } from './wire.js';

const refusedInside = (tool: string) =>
  fail(
    'internal',
    `\`${tool}\` failed on the server.`,
    "Nothing was changed by this refusal. Try once more; if it fails again, tell the install's administrator and give the time of the call.",
  );

/// Offered on every write, so an agent can see what a call would do before it does it.
const DRY_RUN = z
  .boolean()
  .optional()
  .describe('Run the call and answer what it would do, then undo it: nothing is written.');

/// Thrown out of a write's transaction to undo it, carrying what the write answered on the way.
class Rehearsed extends Error {
  constructor(readonly answer: Answer) {
    super('dry run');
  }
}

/**
 * A write run for real inside its transaction and then rolled back. The handler cannot tell, so the
 * answer is the one the call would get, refusals included, and the audit row and idempotency
 * receipt it wrote go with the rollback. Writes touch only the database (a pull is queued, not
 * sent), which is what makes the rollback the whole of the undo.
 */
async function rehearse(shape: ToolShape, asked: Record<string, unknown>, caller: Caller) {
  const answer = await atomically(async (): Promise<never> => {
    throw new Rehearsed(await owingNothing(async () => await shape.run(asked, caller)));
  }).catch((err: unknown) => {
    if (err instanceof Rehearsed) return err.answer;
    throw err;
  });
  if (answer.isError) return answer;
  const said = answer.content[0]?.text ?? '';
  return {
    ...answer,
    content: [
      {
        type: 'text' as const,
        text: said.startsWith('Dry run')
          ? said
          : `Dry run, nothing written. Sent without dryRun, the call would answer: ${said}`,
      },
    ],
    structuredContent: { ...answer.structuredContent, dryRun: true },
  };
}

/**
 * One call, from the scope check to the audit row. A throw in the domain or in the audit is the
 * server's fault and not the caller's, so the cause goes to the log where somebody can read it, and
 * the agent gets a refusal it can act on: no message and no stack, which name hosts, tables and
 * paths. A write runs in one transaction with its own audit row, so the refusal's "nothing was
 * changed" holds whichever of the two threw. A dry run leaves the row a read leaves.
 *
 * Every write runs through `writeTurn`, so the lanes it needs are taken before its transaction opens
 * and kept until it ends. On a single-connection database (PGlite) that is the process-wide lane: the
 * transaction holds the one connection, which a turn on any other lane needs to finish. A pooled
 * PostgreSQL database takes only the lanes the write asks for, since `ALL` there would freeze every
 * ingest for an unrelated save; a write declared `processLane` reaches `ALL` itself and starts with it.
 */
async function attempt(
  spec: (typeof SERVED)[number],
  shape: ToolShape,
  asked: Record<string, unknown>,
  caller: Caller,
): Promise<Answer> {
  const context = { tool: spec.name, keyId: caller.key?.id ?? caller.grant?.id };
  const dry = spec.writes && asked.dryRun === true;
  const proposing =
    spec.writes && caller.person && caller.assistantTurn && caller.confirmed !== true
      ? caller.assistantTurn
      : null;
  let answer: Answer;
  let proposed = false;
  const mayPropose = Boolean(proposing && caller.person && assistantProposes(spec, caller.person));
  try {
    const refused = mayPropose ? null : guard(spec.action, caller, spec.writes, spec.name);
    if (refused) answer = refused;
    else if (proposing && mayPropose) {
      answer = await proposing.propose(spec.name, shape.title, asked, caller);
      proposed = true;
    } else {
      const measurement = await measurementFor(caller);
      const converted = inputFor(spec.name, asked, measurement);
      const write = async () =>
        dry
          ? rehearse(shape, converted, caller)
          : atomically(async () => await shape.run(converted, caller));
      const everywhere = deps().database.singleConnection || shape.processLane === true;
      const raw = await (spec.writes
        ? writeTurn(write, everywhere ? [ALL] : [])
        : shape.run(converted, caller));
      answer = answerFor(spec.name, raw, measurement, asked);
    }
  } catch (err) {
    failed('mcp tool', err, context);
    answer = refusedInside(spec.name);
  }
  if (!caller.person && ((spec.writes && !dry) || !isAgent(caller))) return answer;
  /// A proposal and a confirmation audit themselves: neither is a read.
  if (proposed) return answer;
  if (caller.person && caller.confirmed === true && spec.writes) return answer;
  try {
    await askedOf(caller, spec.name, asked, answer);
  } catch (err) {
    failed('mcp audit', err, context);
    return refusedInside(spec.name);
  }
  return answer;
}

function configFor(spec: (typeof SERVED)[number], shape: ToolShape, provider: boolean) {
  const fields = { ...shape.input, ...(provider ? shape.providerInput : {}) };
  return {
    title: shape.title,
    description: spec.does,
    inputSchema: z.object(spec.writes ? { ...fields, dryRun: DRY_RUN } : fields),
    annotations: { title: shape.title, ...shape.annotations },
    /// What a client holding an OAuth token needs to call it: `read` for a tool that only
    /// looks, `write` for one that changes something. A key or a person at a terminal needs
    /// no scope. Declared per tool, so a chat app can tell which calls ask for write.
    _meta: { securitySchemes: [{ type: 'oauth2', scopes: [spec.writes ? 'write' : 'read'] }] },
  };
}

/**
 * A server for one caller. Over HTTP the transport is built per request, so the key is captured
 * once and a server never answers for two keys. A stdio server lives as long as the process, so it
 * passes a function instead and the key is read again on every call: a revoked key stops at once.
 *
 * `initialize` and `tools/list` answer without a key on purpose — a client with no key must see a
 * server that tells it what is missing, not a dead one.
 */
/// The same tools on every server, with their Zod objects built once instead of once per request.
const REGISTERED = SERVED.flatMap((spec) => {
  const shape = HANDLERS[spec.name];
  if (!shape) return [];
  return [
    {
      spec,
      shape,
      config: configFor(spec, shape, false),
      providerConfig: configFor(spec, shape, true),
    },
  ];
});

export function createFleetMcpServer(
  who: Caller | (() => Promise<Caller>),
  options: { provider?: boolean } = {},
): McpServer {
  const server = new McpServer(
    { name: 'routly', version: VERSION },
    { instructions: INSTRUCTIONS },
  );
  /// Over HTTP every request builds its own server, so the handshake that named the client is gone
  /// by the call and the transport's header names it instead; a stdio server keeps the handshake.
  const current = async (): Promise<Caller> => {
    const caller = typeof who === 'function' ? await who() : who;
    const told = server.server.getClientVersion();
    const client = caller.client ?? clientName(told && `${told.name}/${told.version}`);
    return client ? { ...caller, client } : caller;
  };

  for (const { spec, shape, config, providerConfig } of REGISTERED) {
    // A denied tool reaches neither the catalog nor its forged-call guard.
    const fixed = typeof who === 'function' ? null : who;
    if (fixed?.person && !assistantAllowed(spec, fixed.person, fixed.confirmed === true)) continue;
    server.registerTool(
      spec.name,
      options.provider ? providerConfig : config,
      /// The scope check is here and not in a middleware: `initialize` and `tools/list` must stay
      /// open, and this is the only place a call is about to touch the fleet.
      async (input): Promise<Answer> => {
        const caller = await current();
        const asked = (input ?? {}) as Record<string, unknown>;
        return await attempt(spec, shape, asked, caller);
      },
    );
  }

  /// Addressing, so a client can point at one unit or one card instead of describing it. Both are
  /// reads every role may do, which is still a key: the fleet is not public.
  server.registerResource(
    'unit',
    new ResourceTemplate('routly://unit/{id}', { list: undefined }),
    { title: 'A unit', description: 'One vehicle with where it is and what it is doing.' },
    addressed('unit', current, async (id) => {
      const found = (await listUnits(await installZone(), [id]))[0];
      return found && unitAnswer(found);
    }),
  );

  server.registerResource(
    'event',
    new ResourceTemplate('routly://event/{id}', { list: undefined }),
    { title: 'A card', description: 'One card on the board, with the unit it happened on.' },
    addressed('event', current, async (id) => {
      const row = await findCard(id);
      return row && (await toCard(row));
    }),
  );

  return server;
}

/// One addressed read: guarded, audited and logged like a tool call, so a lookup that throws
/// answers `internal` instead of the error's own text.
function addressed(
  what: 'unit' | 'event',
  current: () => Promise<Caller>,
  find: (id: string) => Promise<Record<string, unknown> | undefined>,
) {
  const tool = `resource.${what}`;
  return async (uri: URL, variables: Record<string, string | string[]>) => {
    const caller = await current();
    const id = String(variables.id);
    let answer: Answer | undefined;
    let found: Record<string, unknown> | undefined;
    try {
      answer = guard(null, caller) ?? undefined;
      if (!answer) {
        found = await find(id);
        if (found) found = resourceFor(what, found, await measurementFor(caller));
      }
      if (!answer && !found) answer = missing(what, id);
    } catch (err) {
      failed('mcp resource', err, { tool, keyId: caller.key?.id ?? caller.grant?.id });
      answer = refusedInside(tool);
    }
    try {
      if (isAgent(caller)) await askedOf(caller, tool, { id }, answer);
    } catch (err) {
      failed('mcp audit', err, { tool, keyId: caller.key?.id ?? caller.grant?.id });
      return contents(uri.href, refusedInside(tool));
    }
    return contents(uri.href, answer ?? scrub(found ?? {}));
  };
}

/// The id a read was about, so "who looked at this card" finds agents too.
const ABOUT = ['id', 'eventId', 'unitId', 'vehicleId', 'unit', 'zoneId', 'alertId'] as const;

/// A read by an agent, tool or resource, leaves a row naming the key, what it asked and the refusal
/// code if refused. Writes leave their own row in `writes/`. No key, no row: nobody is named and no
/// organisation is set to write it under.
async function askedOf(
  caller: Caller,
  tool: string,
  asked: Record<string, unknown>,
  answer: Answer | undefined,
) {
  // Provider-produced values can quote the question. An assistant audit therefore keeps its
  // actor, tool and refusal only; neither `about` nor a detail argument is a validated
  // fleet identity. Ordinary key and connected-app auditing retains its address and arguments.
  const about = caller.person
    ? ''
    : (ABOUT.map((field) => asked[field]).find((v) => typeof v === 'string') ?? '');
  return audited(caller, caller.person ? 'assistant.read' : `agent.${tool}`, about, {
    ...(caller.person ? { tool } : scrub(asked)),
    ...(answer?.isError ? { refused: answer.structuredContent?.code ?? true } : {}),
  });
}

const missing = (what: string, id: string) =>
  fail(
    'not_found',
    `no ${what} with id ${id}`,
    `List them first: a ${what} id comes from the tool that answers them, never from a name.`,
  );

/**
 * A resource answers JSON, whether it found the thing or not: a refusal a client can parse beats a
 * sentence it has to read. A refusal arrives as an `Answer`, of which only the structured half is
 * worth writing out — the text half says the same thing a second time.
 */
const contents = (uri: string, body: Answer | Record<string, unknown>) => {
  const answer = 'structuredContent' in body ? (body as Answer) : null;
  const data = answer ? answer.structuredContent : body;
  /// A refused read keeps the challenge the guard put on its answer, so a client reading the
  /// body is told to authenticate or widen its scope as well as one reading the header.
  const carried = (answer?._meta ?? {}) as Record<string, unknown>;
  const meta = {
    ...carried,
    ...(answer?.isError ? { [REFUSED_MARK]: answer.structuredContent?.code } : {}),
  };
  return {
    contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }],
    ...(Object.keys(meta).length > 0 ? { _meta: meta } : {}),
  };
};
