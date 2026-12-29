# One call, end to end

## Three transports, one server

`createFleetMcpServer` in `apps/server/src/mcp/server.ts` builds the whole tool list; the caller
supplies the transport.

| Way in         | Transport                  | Who the caller is                                                                            |
| -------------- | -------------------------- | -------------------------------------------------------------------------------------------- |
| `POST /v1/mcp` | Streamable HTTP, stateless | the key in `Authorization: Bearer fsk_…`, or a connected app's OAuth access token (`fsoa_…`) |
| `routly call`  | the same HTTP endpoint     | the key in `$ROUTLY_KEY`                                                                     |
| `routly mcp`   | stdio, on the box itself   | `--key fsk_…`, or `$ROUTLY_KEY`                                                              |

HTTP is stateless: each request builds a server, answers and is thrown away. Nothing an agent sent
on `initialize` survives to its `tools/call`, which is why the client name travels in a header
(see [trust.md](trust.md)).

`initialize` answers with the usage rules in `mcp/instructions.ts`, so a client connected by URL
learns how to read the tools without installing the skill.

## The path of a `tools/call`

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant R as routes/mcp.ts
  participant S as mcp/server.ts attempt()
  participant G as guard()
  participant H as handler
  participant D as domain
  participant A as audit

  C->>R: POST /v1/mcp tools/call {name, arguments}
  R->>R: read the key, set the organisation, read X-Routly-Client
  R->>S: createFleetMcpServer(caller)
  S->>S: zod parses the arguments against the tool's input schema
  S->>G: guard(action, caller)
  alt refused
    G-->>C: isError, {error, code, hint}
  else allowed
    alt a read
      S->>H: run(input, caller)
      H->>D: query
      D-->>H: rows
      H-->>S: ok(sentence, data)
      S->>A: agent.<tool> row (when a key called)
    else a write
      S->>S: atomically(...) — see writes.md
    end
    S-->>C: {content, structuredContent}
  end
```

The handler never touches the database: Biome refuses an import of `db/client.js` or `drizzle-orm`
under `mcp/`, so every query lives in `domain/` where the console's routes call it too.

## The credential check

`guard(action, caller)` in `mcp/caller.ts` runs before every handler. A key is checked against its
state, its owner's role and its own actions; a connected app's grant acts with the person's current
role inside the key ceiling and the access the person approved at consent. An OAuth access token
(`fsoa_…`) is resolved before the transport: an unknown, revoked or expired token, one minted for
another `resource`, or one whose person or organisation is gone answers 401 with
`WWW-Authenticate: Bearer error="invalid_token"` before any tool runs.

```mermaid
flowchart TD
  S[call] --> K{credential presented?}
  K -- no --> NK["no_key<br/>hint: send Authorization: Bearer fsk_…"]
  K -- "key fsk_…" --> V{key known and live?}
  K -- "OAuth fsoa_…" --> O{grant live, token unexpired,<br/>resource this install?}
  O -- no --> E401["HTTP 401 invalid_token<br/>WWW-Authenticate: Bearer error=…"]
  O -- yes --> R{tool needs an action?}
  R -- no --> W{writing tool on a<br/>read-only grant?}
  R -- yes --> M2{"person's role now allows it<br/>inside KEY_ACTIONS?"}
  M2 -- no --> NA2["not_allowed<br/>hint: which role would"]
  M2 -- yes --> W
  W -- yes --> IS["insufficient_scope<br/>single call: 403 with WWW-Authenticate<br/>batch: 200, challenge in _meta"]
  W -- no --> OK[run]
  V -- unknown --> UK["unknown_key<br/>hint: copied whole? minted here?"]
  V -- revoked --> RV["not_allowed<br/>hint: mint a new one"]
  V -- expired --> EX["expired<br/>hint: mint a new one"]
  V -- live --> R2{tool needs an action?}
  R2 -- "no (a read every role may do)" --> OK
  R2 -- yes --> M{"role allows it<br/>and KEY_ACTIONS allows it<br/>and the key's own set holds it"}
  M -- no --> NA["not_allowed<br/>hint: which key or role would"]
  M -- yes --> OK
```

For a read-only grant the role check comes first: a writing tool its person's role inside
`KEY_ACTIONS` would not allow answers `not_allowed`, which no wider scope fixes, and only a call the
role allows but the read-only access does not is `insufficient_scope`. A single such call is
answered HTTP 403 with `WWW-Authenticate`; in a JSON-RPC batch the HTTP status stays 200, and the
refused item carries the challenge in `_meta["mcp/www_authenticate"]`.

The action each tool needs is the `action` column of `MCP_TOOLS` in the contract; the role table and
`KEY_ACTIONS` are in `packages/contract/src/plain/`. A key or an OAuth access token works only at
`/v1/mcp`: anywhere else a key gets 401 with `ELSEWHERE`, and a non-key bearer is left to the
session reader.

`tools/list` shows every tool to every key. A call the key may not make is refused with a hint
naming what would allow it, which teaches a model more than a tool that silently is not there.

## Refusals are results

A refusal is an ordinary tool result with `isError: true`, built by `fail(code, error, hint)` in
`mcp/wire.ts`:

```json
{
  "error": "no unit group with id nope",
  "code": "not_found",
  "hint": "Group ids come from `list_unit_groups`, never from a name."
}
```

- `code` is stable and meant for a program: `bad_request`, `invalid` (a value was refused
  with its path), `too_many` (the answer would be over the limit: ask for less),
  `too_many_proposals` (the answer already holds as many proposed changes as it may: confirm or
  discard one, then ask again), `not_found`,
  `conflict` (the record changed since it was read, or something else already holds what was asked
  for: read it again before another try), `not_allowed`, `units_locked` (units are added by the
  provider of this install), `no_key`, `unknown_key`, `expired`, `key_reused`, `internal`,
  `insufficient_scope` (a connected app was approved read-only and the tool writes, and the
  person's role would allow the action: the result carries the `mcp/www_authenticate` challenge
  that asks for the write scope; a single call is answered HTTP 403, while in a batch the HTTP
  status stays 200 and only the refused result carries the challenge).
- `hint` says what to do instead, never "try again" when trying again will not work.
- A throw inside a handler is the server's fault: the cause goes to the log, and the caller gets
  `internal` with no message and no stack, which would name hosts, tables and paths, and the
  promise that nothing was changed.

## Lists are paged

Every list answers `{rows, total, nextCursor}` through `page()` and `window()` in `wire.ts`:

- `limit` is rows per page, `FS_PAGE_MCP` by default and `FS_PAGE_MCP_MOST` at most;
- `nextCursor` is passed back unread and is absent past the last page;
- `fields` asks for only the columns needed, so a model does not read what it will not use.

Dates are days in the install's time zone. `list_events` with no `from` reaches back to the first
card stored; `get_idling` with no window covers the last seven days.
