# Agent access

How an agent authenticates to this install, and how narrow its rights can be made. There are two
credentials, for two kinds of agent: an API key for a script or a terminal, and an OAuth connection
for a chat app. Both ask the same action table, and neither reaches past it.

## What the spec asks for

MCP's authorization section (revisions 2025-06-18, 2025-11-25 and 2026-07-28) describes one
model: the MCP server is an OAuth 2.1 protected resource, the client discovers an
authorization server through Protected Resource Metadata (RFC 9728) at
`/.well-known/oauth-protected-resource`, reads that server's own metadata (RFC 8414), runs
an authorization code flow with PKCE, and binds the token to this resource with a `resource`
parameter (RFC 8707) so a token minted for one server cannot be replayed at another. Clients
that have no registration get one through Dynamic Client Registration (RFC 7591) — deprecated
in 2026-07-28 in favour of Client ID Metadata Documents, and not offered here. A request without
a token is refused with 401 and a `WWW-Authenticate` challenge naming the metadata URL; a token
that lacks a scope is refused with 403 and `insufficient_scope`, and the refusal carries
`_meta["mcp/www_authenticate"]` with `error` and `error_description` so a chat app can offer to
reconnect.

Two words in that section matter more than the rest of it. Authorization is **OPTIONAL**, and
an HTTP transport **SHOULD** — not MUST — conform. The scopes themselves are entirely
server-defined: the spec says what to publish and how to refuse, never what the names are.

## Two agents, two credentials

| Agent                                                  | Credential                                                     | Where it gets one                                                             |
| ------------------------------------------------------ | -------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| a script, a CI job, a terminal, an editor's MCP client | an API key `fsk_…`                                             | a person mints it on Account → API keys, `routly key issue` or `routly login` |
| a chat app, such as ChatGPT's custom MCP server        | an OAuth 2.1 grant: a code exchanged for `fsoa_…` and `fsor_…` | the person approves the app at the consent page                               |

### Keys stay for scripts and terminal agents

A key is what it was before: an opaque `fsk_…` secret sent as `Authorization: Bearer` or
`x-api-key`, with no expiry, minted by a person for themselves, shown once and stored only as a
hash. It works at `/v1/mcp` and nowhere else — every other route answers 401 `ELSEWHERE`, which
`routes/elsewhere.test.ts` holds over the whole route table — and carries an explicit action set
from `packages/contract/src/plain/access.ts`, the one action table in the product.

That set is always a subset of what its owner's role allows and a subset of `KEY_ACTIONS`, the
ceiling of what any key may ever do. Three actions sit permanently outside the ceiling:
`keys.write`, because a key that can mint keys is a privilege escalation with extra steps;
`users.write`, because a leaked key must not be able to lock its owner out of their own console;
and `media.delete`, because evidence deletion is not an errand to delegate. `guard()` asks three
questions on every call — is the key live, is the action inside the key's own set, is its owner's
role still allowing it — and refuses with a hint that says which of the three failed, because an
agent reads the hint and a human reads the audit row. A key's last use is stamped, and a call that
runs — or a read that is refused — leaves an audit row naming the key, its owner and the client
that sent it; a write the guard refuses before it runs leaves none, only a row in the API request
log.

Nothing about a key changed when OAuth arrived: the header is the same, the `.mcp.json` snippet the
console shows is the same, and every key already minted keeps working. The protected-resource
document is still published, so an MCP client that speaks the spec can learn what it is talking to
and which rights exist rather than guessing from a 401.

### OAuth is for chat apps

ChatGPT connects to a custom MCP server either with OAuth or with no sign-in; there is no field
for an API key. OpenAI's auth guide and the MCP authorization rules therefore ask a server that
wants to be a ChatGPT connector to publish Protected Resource Metadata naming an authorization
server, serve that server's own metadata, support Client ID Metadata Documents, accept only
authorization code with PKCE `S256`, require a `resource` and return `iss`. When the first
decision here was written this install served one company on its own box and the question was
whether to build all of that for one already signed-in owner. The hosted product now serves fleets
it does not own, and the decision itself said to revisit OAuth "if the product ever serves a fleet
it does not own". This is that revisit.

Keys are not replaced. A script or a terminal agent has no browser to send a person through
consent, and an API key with an action set remains the credential it needs. The two answer the same
action table and the same `guard()`: a grant acts as its person with their role as it stands at
each call, inside `KEY_ACTIONS`, and only as far as the access approved at consent. Scope
hierarchies, which 2026-07-28 makes a MUST for servers that publish them, fall out of the flat
action table for free: no action implies another, and the subset check is the whole of the rule.

## How a chat app connects

### Discovery and the public address

Two documents are published, and both derive every address from the install's public origin — the
`FS_PUBLIC_URL` origin when it is set, never a request's Host or forwarded headers:

- `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/v1/mcp`
  (RFC 9728 allows both spellings): `resource` is `https://<install>/v1/mcp`,
  `authorization_servers` is `[<install>]`, `scopes_supported` is `read`, `write`,
  `offline_access`, and `resource_documentation` is `<install>/docs/agent-access`.
- `/.well-known/oauth-authorization-server` (RFC 8414): `issuer`, `authorization_endpoint`
  (`<install>/oauth/authorize`), `token_endpoint` (`/v1/oauth/token`), `revocation_endpoint`
  (`/v1/oauth/revoke`), `response_types_supported: ["code"]`, `grant_types_supported:
  ["authorization_code", "refresh_token"]`, `code_challenge_methods_supported: ["S256"]`,
  `client_id_metadata_document_supported: true`, `authorization_response_iss_parameter_supported:
  true`, `token_endpoint_auth_methods_supported: ["none"]`, and the same three scope names.

Without `FS_PUBLIC_URL` the origin is taken from a loopback `Host` — `localhost`, `127.0.0.1` or
`[::1]`, with its port — and the scheme from `X-Forwarded-Proto` when a proxy sends `http` or
`https`, otherwise from the request's own scheme, so a local run publishes
`http://localhost:5181/v1/mcp` and one behind a local TLS proxy `https://localhost:5181/v1/mcp`.
Any other Host is refused with 400, rather than echoing a caller's name into an issuer; a public
install sets `FS_PUBLIC_URL`. [04-deploy.md](04-deploy.md) says how compose sets it.

### The client is a metadata document

There is no registration endpoint and no Dynamic Client Registration. An app's `client_id` is an
`https` URL that answers with JSON naming the app (`client_name`) and its `redirect_uris`
(Client ID Metadata Documents); the client id must equal that URL. Fetching that address is a
request to somewhere a stranger chose, so it is HTTPS only, resolves every address through the
outbound guard and connects to the one it checked (no private, loopback, link-local, unique-local
or metadata address; no DNS rebinding), follows no redirects, and has a byte ceiling, a time
ceiling and ceilings on the redirect URIs and the name a document may claim. A document that
parsed is cached per organisation for `FS_OAUTH_CLIENT_CACHE_MINUTES`, and a document that fails
is refused before any redirect is built.

### Authorization request and consent

The app sends the browser to `/oauth/authorize` on the console. The console is served behind the
ordinary sign-in, second step included, so a signed-out person signs in and comes back to the same
request. The page itself calls `GET /v1/oauth/request`, which checks the request against the
client's document:

- `response_type=code` only; `code_challenge_method` must be `S256` and the challenge must be a
  SHA-256 challenge — a missing method and `plain` are refused rather than downgraded;
- `redirect_uri` must match one of the client's exactly, character for character;
- `resource` is required and must be this install's `https://<install>/v1/mcp`;
- scopes may be `read`, `write` or `offline_access`; `read` is the default; a request not asking
  for `write` cannot approve it;
- `state` is echoed on the answer; a `state` longer than `FS_OAUTH_STATE_CHARS` is refused and not
  echoed. `prompt=consent` and `response_mode=query` are accepted; other `prompt` or `response_mode`
  values, and parameters only other OAuth profiles define (`nonce`, request objects), are refused
  when present rather than ignored.

A refusal the app must hear about is redirected to its `redirect_uri` with `error`,
`error_description`, `state` and `iss`; only a client or redirect URI the install cannot trust is
refused without a redirect. An acceptable request becomes a single-use pending row bound to the
signed-in person, expiring after `FS_OAUTH_CONSENT_MINUTES`; the pending id is also the form's
cross-site token.

The consent page names the app and the domain its metadata came from, the fleet, and offers
**Read only** (the default) — and **Read and change** too when the app asked to change — with
**Allow** and **Deny**. It is a console
route outside the application frame, served behind the console's `frame-ancestors 'none'` policy;
the OAuth routes answer `Cache-Control: no-store`, `X-Frame-Options: DENY` and their own
`frame-ancestors 'none'`. Approving is refused in a support session opened for someone else. Allow
creates the grant and a code and sends `code`, `state` and `iss` back; Deny sends `access_denied`
with the same `state` and `iss`. Both leave an audit row — `oauth.allow` or `oauth.deny` — naming
the person and the app.

### Code, tokens and revocation

`POST /v1/oauth/token` is `application/x-www-form-urlencoded` and answers with `Cache-Control:
no-store` and `Pragma: no-cache`. Only `authorization_code` and `refresh_token` are supported; there
is no implicit, password or client-credentials grant. Every client is public: it names itself with
`client_id`, holds no secret, and `token_endpoint_auth_methods_supported` says so.

- An authorization code lives `FS_OAUTH_CODE_SECONDS` (60) and is single use. Its exchange needs
  the exact `redirect_uri`, the PKCE verifier matching the challenge, the same `resource` and the
  same `client_id`; a mismatch is refused without spending the code, and a code presented twice
  ends the whole grant.
- An access token lives `FS_OAUTH_ACCESS_MINUTES` (60) and a refresh token
  `FS_OAUTH_REFRESH_DAYS` (30). Every refresh rotates the refresh token; presenting an already
  rotated one is reuse and ends the whole grant, as a spent code does. The answer echoes the scope
  the grant already holds (`read offline_access`, or `read write offline_access`) and can never
  widen it.
- A token answers to `fsoa_…`, a refresh token to `fsor_…`, a code to `fsoc_…`, and only their
  SHA-256 hash is stored, like a key.
- `POST /v1/oauth/revoke` is RFC 7009: `token` and `client_id` are required, and for any token it
  is given — one it does not know, or one issued to another app — it answers 200, leaving another
  app's token alone so the endpoint cannot be used to probe. A token its own app names ends the
  whole grant. A malformed form (a field missing or sent twice) answers 400.

### At `/v1/mcp`

A bearer that is not an `fsk_` key at `/v1/mcp` is looked up as an OAuth access token; anywhere
else a non-key bearer is left to the session reader. The lookup runs across organisations because
the token arrives before any session, then resolves to the grant's person and organisation: the
grant must be live and not revoked, the token must be an unexpired access token of that grant, and
both the person and the organisation must still exist. The grant's `resource` is checked on every
call. An unknown, revoked or expired token, one issued for another resource, or one whose person or
organisation is gone answers 401 with `WWW-Authenticate: Bearer error="invalid_token"` before any
tool runs.
`readOnlyHint` stays right on every tool, because ChatGPT treats a tool without it as a write and
asks the person first; every tool also declares `_meta.securitySchemes`.

A read-only grant may call only tools that read: a call to a writing tool its person's current role
would allow is refused `insufficient_scope` with a `write` challenge, so the app can ask the person
to reconnect with change access; if the person's role inside `KEY_ACTIONS` would refuse the action
anyway, the answer is `not_allowed` instead. A single call is answered HTTP 403 with
`WWW-Authenticate`; in a JSON-RPC batch the HTTP status stays 200, and only the refused item carries
the challenge in its `_meta["mcp/www_authenticate"]`. A read-and-change grant reaches only what its
person's current role allows inside `KEY_ACTIONS` — a demotion takes effect on the next call — and
never `keys.write`, `users.write` or `media.delete`. The request log names the person and the app,
and the audit rows name the app in `actorName` and carry the grant id and the person's id
(`grantId`, `owner`) in the detail, as a key's row carries the key and its owner; a write the guard
refuses before it runs leaves no audit row, only its row in the request log.

### Connected apps and ending a grant

Account → Connected apps lists a person's own connections: the app's name and domain, the access,
when it was connected and when it last used the token, and **Disconnect** behind a confirmation.
Anyone holding `keys.write` sees everyone's grants with the person's name and may disconnect any of
them. `DELETE /v1/oauth/grants/:id` ends the grant, not merely the token that happens to be
current, and leaves an `oauth.revoke` audit row naming the person and the app.

A grant also ends when its person is removed or deletes their own account — in the same transaction,
so a restored person comes back without their connections — and when the organisation is deleted,
in the same transaction as the deleted marker, with one `oauth.revoke` row per grant recording the
grant's own person and revocation time; a restored organisation brings back the fleet and its keys
without reviving an app. A consent racing an organisation deletion is refused rather than allowed
to insert a grant after the batch. An access token that is unknown, has expired, or whose grant was
ended or whose person or organisation is gone answers 401 with `error="invalid_token"`. A grant
in another organisation is neither visible nor revocable, which row-level security enforces and the
route tests hold.

## What was rejected

**A full in-process OAuth 2.1 authorization server for a one-company install.** This was the first
decision, and it was right for what the product then was: one company, one box, one owner, its own
hardware, no third party asking for delegated access to someone else's fleet and nobody to show a
consent page to. The failure modes of issuer identity, token endpoints and rotation were worse
than the problem they removed. The hosted product now serves fleets it does not own and chat apps
need OAuth to connect at all, so the install answers the spec — but inside the existing authorisation
and action tables, with no signing keys (tokens are opaque and hashed), no client registration
endpoint, and keys still doing everything they did.

**Delegating to an external identity provider** — Auth0, Keycloak, the customer's Entra. It solves
a problem this install does not have, and it makes an air-gapped or intermittently-connected box
unable to authenticate an agent sitting on the same LAN. A single-tenant appliance that needs the
internet to let its own owner's agent read its own database is worse than one that does not.

**Dynamic Client Registration.** RFC 7591 is deprecated in 2026-07-28 in favour of Client ID
Metadata Documents, which is also the method OpenAI prefers; an open registration endpoint would
let anyone add clients to an install. The metadata document keeps the client's identity with the
client and bounds what fetching it can cost.

**OpenID Connect sign-in to Routly, SSO or SAML.** Out of scope: the app gets delegated access to a
fleet, not a Routly account, so there is no ID token and `nonce` is refused. Keys remain for scripts
and terminal agents, because a machine without a browser cannot run a consent flow.

**Keeping role-only keys.** The cheapest option, and the one rejected in favour of an action set. A
role is three points on a line; what an agent needs is a set. An agent that only reads reports has no reason
to hold `sd.request`, and an owner who can only choose between `viewer` and `operator` cannot
express that.

**A second rights list for keys, beside the role table.** Tempting, because key rights and
console rights are not quite the same question. Rejected: two tables drift, and the day they
disagree is the day a refusal cannot be explained. The ceiling (`KEY_ACTIONS`) is a filter
over the one table, not a table of its own.

## Thresholds

A key has no expiry: `createApiKey` always writes `expiresAt: null`, and the console mints one
from a name alone.

The OAuth numbers are in `config/limits.ts` (`config/accessLimits.ts` holds them), each with its
own `FS_*` variable. Product thresholds are choices an install may reasonably want different;
protective ones guard the server and the comment beside each says which it is.

| Variable                          | Default | What it bounds                                                                   |
| --------------------------------- | ------- | -------------------------------------------------------------------------------- |
| `FS_PUBLIC_URL`                   | unset   | the public origin every OAuth document names; compose sets `https://$FS_DOMAIN`  |
| `FS_OAUTH_CLIENT_BYTES`           | 65536   | most of a Client ID Metadata Document read into memory (protective)              |
| `FS_OAUTH_CLIENT_TIMEOUT_SECONDS` | 5       | how long fetching a stranger's metadata document may hold a request (protective) |
| `FS_OAUTH_CLIENT_CACHE_MINUTES`   | 60      | how long a fetched document is trusted before it is read again (product)         |
| `FS_OAUTH_CLIENT_REDIRECTS_MOST`  | 20      | redirect URIs one metadata document may list (protective)                        |
| `FS_OAUTH_CLIENT_NAME_CHARS`      | 120     | longest app name kept and shown at consent (protective)                          |
| `FS_OAUTH_CODE_SECONDS`           | 60      | life of an authorization code (product; single use)                              |
| `FS_OAUTH_ACCESS_MINUTES`         | 60      | life of an access token before the app refreshes (product)                       |
| `FS_OAUTH_REFRESH_DAYS`           | 30      | life of a refresh token before the person reconnects (product; rotated)          |
| `FS_OAUTH_GRANTS_MOST`            | 25      | live grants one person may hold at once (protective)                             |
| `FS_OAUTH_TOUCH_SECONDS`          | 60      | how often a grant's last-used stamp is written (protective)                      |
| `FS_OAUTH_CONSENT_MINUTES`        | 10      | how long a person has to answer the consent page (product)                       |
| `FS_OAUTH_STATE_CHARS`            | 512     | longest `state` echoed on the redirect (protective)                              |

The access thresholds that apply to keys and sign-in — how often a key's last-used stamp is
written, how long a device code waits for approval, and the sign-in and passkey limits — are in the
same table under `access`, as `FS_*` variables like every other number an install might want
different.
