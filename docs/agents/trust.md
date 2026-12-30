# Keys, attribution and what never leaves

## A key is a person's, and acts as that person

An agent never signs in with a password. It holds an API key a person made for themselves: in the
console under Account → API keys, with `routly key issue <name> --owner <email>` on the server,
or through `routly login`, which that person approves in the console. Every call the key makes
is audited as the key, with its owner named in the row's `detail.owner`.

```mermaid
flowchart LR
  P[a person] -- "makes, for themselves" --> K["key fsk_…<br/>owner, no expiry"]
  K -- "only at /v1/mcp" --> S[MCP server]
  K -. "any other route" .-> X["401 ELSEWHERE"]
  S --> R["owner's role now"]
  R --> G{"guard: owner's role ∧ KEY_ACTIONS"}
```

- A key acts with its owner's role as it stands at each call, inside `KEY_ACTIONS`: a promotion or
  a demotion takes effect on the next call, and no key reaches `keys.write`, `users.write` or
  `media.delete`, whoever owns it ([calls.md](calls.md) has the check).
- A key has no expiry. It ends when its owner or anyone who may manage keys revokes it, or with its
  owner: removing a person revokes their keys in the same transaction, and a key with no owner
  never resolves.
- There are no organisation keys. Migration 0040 revoked every key that had no owner, with one
  audit row per organisation saying how many.
- A key works only at `/v1/mcp`. Every other route answers 401 with `ELSEWHERE`, which
  `routes/elsewhere.test.ts` holds over the whole route table, so a leaked key cannot drive the
  console's API.
- Its last use is stamped, so a forgotten key shows up as one.
- The database stores a hash of the key, never the key. It is shown once, when it is minted.
- Every answer is scrubbed of anything shaped like a key (`redact` in `mcp/wire.ts`), error
  messages included, so a key that reaches a log line or a note does not reach the model.

### A connected app is a person's too

A chat app arrives over OAuth instead of with a key, and the same rules hold: the grant belongs to
the person who approved it, acts with their role as it stands at each call inside `KEY_ACTIONS`,
and reaches no further than the read-only or read-and-change access they chose. A call that
runs, and a read that is refused, is audited with the app's name in `actorName` and the grant id and
the person's id as `grantId` and `owner` in `detail`; a write the guard refuses before it runs
leaves no audit row, only its row in the API request log. The grant ends when the
person disconnects it, is removed, or the organisation is deleted — in the same transaction — and
its tokens are opaque and stored only as hashes, like a key. [../06-agent-access.md](../06-agent-access.md)
has the flow, the discovery documents and every threshold.

### Where a client keeps its key

| Client                  | Reads the key from                                                      |
| ----------------------- | ----------------------------------------------------------------------- |
| a plugin or `.mcp.json` | `${ROUTLY_KEY}`, expanded by the client into the `Authorization` header |
| `routly call`           | `ROUTLY_KEY`, then the file `routly login` wrote; never a flag          |
| `routly mcp`            | `ROUTLY_KEY`, or `--key fsk_…`; the flag is visible to `ps` on the box  |

`routly login` keeps its key in `~/.config/routly/credentials.json`, mode 0600, and not in
the OS keychain, which headless servers and CI runners do not have; [cli.md](cli.md) has the
reasoning and the order in which keys are tried.

### Approving a terminal

A device-code login is phishable in one way: someone starts `routly login` themselves and
sends a person the link, hoping they approve it. The approval page guards against that by what it
shows and says, not by a check:

- the code, the client that asked for it, the address it asked from and when;
- a warning to approve only a code the person's own terminal printed a moment ago;
- the key's name. The key is the approver's own and acts with the approver's role, so any signed-in
  person may approve, and an approval cannot hand out more than the approver holds. An approver
  removed before the terminal collects the key leaves the code refused and no key minted.

A code lives ten minutes and yields one key, collected once. Each step leaves an audit row:
`keys.approve` or `keys.deny` by the person who decided, and `keys.mint` with `detail.via: device`
when the terminal collects the key, attributed to the approver.

## Which client made the call

An audit row names the key and its owner, and a key may be shared by several clients: the same
person's key in Claude Code, in a cron script and in the CLI. So each call made with a key also records the
client that sent it, in the row's `detail.client`.

```mermaid
flowchart TD
  H{transport} -- HTTP --> X{"X-Routly-Client header?"}
  X -- yes --> N[its value]
  X -- no --> UA[User-Agent]
  H -- stdio / in process --> I["clientInfo from initialize<br/>name/version"]
  N --> C["clientName(): printable ASCII,<br/>trimmed, at most 120 characters"]
  UA --> C
  I --> C
  C --> A["audit detail.client"]
```

HTTP has its own branch because the endpoint is stateless: the `initialize` that carried
`clientInfo` was a different request, answered by a server that no longer exists. The CLI sends
`X-Routly-Client: routly-cli (<agent>)`, naming the agent harness it detected.

The client name is what the client says it is. It tells an owner which integration made a call,
so a misbehaving script can be found; it is not proof of anything. Access is decided by the key
alone, and the name is cleaned to printable ASCII so it cannot forge a line in a log viewer.

### Reading it back

```sh
routly call list_audit --limit 20 | jq '.rows[] | {at, action, actorName, client: .detail.client, dryRun: .detail.dryRun}'
```

## No telemetry

Neither the server, the console nor the CLI reports usage anywhere. No call counts, no tool names,
no errors, no install id leave the box on their own. What the server does send out is what an
owner configures or can switch off, each with its `FS_*` variable:

| Goes to                   | When                                                                                            | Off with                             |
| ------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------ |
| the gateway               | a footage pull, live view, a camera command                                                     | `FS_GATEWAY_URL` empty               |
| Nominatim (OpenStreetMap) | turning a position into a street address                                                        | `FS_GEOCODER_URL=`                   |
| MET Norway                | the weather of an event up to an hour old: its position to two decimals and the owner's contact | `FS_WEATHER_CONTACT` empty (default) |
| NHTSA vPIC                | reading a VIN into make, model and year                                                         | `FS_VIN_DECODER_URL=`                |
| the mail relay            | invitations and alert letters                                                                   | `FS_SMTP_URL` empty (default)        |
| OpenAI's API              | the owner's switch and a person's connected ChatGPT plan for a reviewed question                | switch off (the default)             |
| a browser's push service  | a notification someone subscribed to                                                            | not subscribing                      |
| Sentry or GlitchTip       | a server failure, to the owner's own DSN                                                        | `FS_SENTRY_DSN` empty (default)      |

The assistant runs on the asking person's own ChatGPT plan, never on a key Routly holds. A person connects it with `routly chatgpt connect` on their own computer: the browser authorises on OpenAI with PKCE, state and nonce, the CLI hands the result to the install through an approved device code, and the install stores the refresh token and the short-lived access token sealed per person and workspace. Routly registers one OAuth client per host (`dynamic_agent_client`, `agent_name_hint=Routly`, `ext_agent_host_id`), binds that `client_id` to the verified subject and workspace, and requires the ID token's nonce, issuer, audience and the `chatgpt.tokens.use.direct` scope before it stores anything. A refresh is serialised per person because OpenAI rotates the refresh token; the credential is usable only by that person and ends on Disconnect, which revokes at OpenAI and says so when revocation is unconfirmed. When the plan is exhausted, not eligible, revoked or unreachable the assistant says which and does not fall back to any paid Routly key. Inference goes only to `POST https://api.openai.com/v1/responses` with `store: false` and `stream: true`, and the model list comes from `GET /v1/models`. Only reviewed questions, permitted read results and the tool definitions the person's role allows may cross its boundary, never credentials, identities, links, clip passwords, user-written prose or footage. A write tool call changes nothing: the server stores it as a signed, short-lived proposal for that person, and the console's confirmation re-reads their live role and runs that one write inside the same guard a key passes. Audit rows retain the person, tool, proposal id and outcome, but no addressed object or tool-argument values: provider-generated arguments can quote the question. Provider conversations are not stored and no question fingerprint is persisted. Synthetic demo answers make no request; provider tests use mocked HTTP.
The CLI talks to `ROUTLY_URL` and nothing else. One fetch goes out for another reason: when a person
connects a chat app, the server reads the app's Client ID Metadata Document from the `https`
address the app named, through the outbound guard that refuses private and loopback addresses
([../06-agent-access.md](../06-agent-access.md)).
