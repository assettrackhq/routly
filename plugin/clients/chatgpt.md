# Routly in the ChatGPT app

Routly signs you in with OAuth instead of an API key. ChatGPT opens Routly's consent
page, where **Read only** or **Read and change** sets what that one connection may do.
Your Routly role still applies; allowing writes never gives you a permission your role
does not have.

## Before you start

- Use Routly on a public HTTPS URL. ChatGPT cannot connect directly to `localhost` or
  a private network. OpenAI's supported alternative is a
  [Secure MCP Tunnel](https://help.openai.com/en/articles/12584461-developing-mode-and-mcp-apps-in-chatgpt).
- ChatGPT's custom MCP connections are available on **Business, Enterprise and Edu**
  workspaces, on the web. OpenAI restricts creation to workspace admins/owners; on an
  Enterprise/Edu workspace an authorised developer may also create a connection. Its
  [custom MCP server guide](https://help.openai.com/en/articles/12584461-developing-mode-and-mcp-apps-in-chatgpt)
  is the authority for eligibility and the current menu labels. Before submission, the
  maintainer must record the actual plan and date of a walkthrough in the issue.
- On a personal Free, Plus, Go or Pro plan you cannot add this custom server. Install
  a published ChatGPT plugin from the directory instead; Routly's directory listing is
  a separate submission step. A personal plan can also use [Codex](codex.md) with an API key.
- Your install sets `FS_PUBLIC_URL` to its public HTTPS API origin, such as
  `https://fleet.example.com`, not an internal address or a console-only website.
- `FS_PUBLIC_HOST` is the bare hostname or IP address that cameras dial, normally
  `fleet.example.com`. `share_clip` also uses this value verbatim as the base of its link,
  producing `fleet.example.com/share/<token>` for that example. Never set it to an `https://`
  origin: the gateway gives the same value to cameras as their attachment, media and FTP target.

## Add a custom connection

These steps follow the current Plugins experience. An admin/owner does this once,
checks the tools, and publishes the connection to the workspace. On the older custom
app experience, use **Workspace settings → Apps → Create** instead and select **Scan
Tools**. OpenAI may label the published section **Apps** rather than **Plugins**.

1. Open **Plugins**, select **+**, then **Add custom MCP server**.
2. Name it `Routly` and enter your public endpoint as
   `https://fleet.example.com/v1/mcp` (with your own origin).
3. Select **OAuth** authentication. Do not enter a Routly API key in a custom header.
   OpenAI handles client registration and the authorization-code flow; Routly's MCP
   resource metadata points it to its OAuth discovery document. OpenAI's plugin
   [package guide](https://developers.openai.com/plugins/deploy/submission) calls this
   client-registration mode `cimd`.
4. Read ChatGPT's risk warning for the server. Confirm it only if you trust this Routly
   origin, then select **Create as a plugin**.
5. Routly opens `/oauth/authorize`. Sign in to the console if asked. Check the client
   identity and choose **Read only** to inspect the fleet, or **Read and change** to
   enable the consent page's review, footage, sharing, reporting and fleet-management
   writes. **Read only** is the safer starting point.
6. Wait for ChatGPT to discover the tools, then start a new chat, type `@` and choose
   **Routly**. The administrator must publish the connection before other workspace
   members can use it. On Enterprise/Edu, admins can restrict its tools and audience.

Routly's public OAuth metadata advertises `read`, `write` and `offline_access`, its
client-id metadata documents, and refresh-token support. A user signs in with their own
Routly account, not with a workspace customer's shared key. ChatGPT's own controls,
such as requiring confirmation before a write, still apply. Access and refresh tokens
are opaque random secrets stored as hashes. Refresh remains valid with the stored grant
and token, including its expiry and revocation state; no OAuth signing-key variable
exists.

To remove access, open **Account → Connected apps** in the console and choose
**Disconnect** for ChatGPT. Disconnecting ends the entire stored grant, not just its
current access token. Disconnecting in ChatGPT alone removes its workspace connection;
it need not revoke an already-issued Routly token.

## Try a few questions

With Read only or Read and change:

- “Which units are moving now, and which cameras have gone offline?”
- “Summarise this week's mileage by unit and total the fleet's distance.”
- “Which units burned fuel while idling yesterday?”
- “Find the nearest unit to these coordinates, within 20 km.”

With Read and change, Routly still asks its tool's rules and your role before writing:

- “Review the newest event about phone use and mark it as action needed.”
- “Pull the road-facing footage around last Tuesday's crash event.”
- “Make a share link for the clip on that card, ending in two days.”
- “Add a comment to the trip I just opened.”

ChatGPT needs a current fleet state or a selected card, rather than a promise to do
something later. Check the unit id, date and consequences before approving a deletion
or an irreversible-looking action. Every Routly write leaves an audit row.

## When a tool is refused

The answer carries `error`, `code` and `hint`:

| Code | What it means and what to do |
| --- | --- |
| `not_allowed` | The person's Routly role, the connected app's action set or an API key's allowed actions exclude this operation. An owner can review the relevant permissions. |
| `insufficient_scope` | This OAuth connection was granted **Read only**. Reconnect with **Read and change** if writes are required. |
| `expired` | The API key has expired. A personal OAuth connection instead needs its own reauthorization. |
| `no_key` or `unknown_key` | The credential is absent, or is not known to this install. Connect through OAuth, or check the complete key and the installation that issued it. |

Domain refusals retain their own lower-case codes, such as `bad_request` for a rejected
request and `not_found` for a missing domain item.

## Prepare the directory package

The package in [`../mcp.json`](../mcp.json) is a **template**, not a running Routly
service. Its `example.com` origin follows OpenAI's illustrative package example; that
origin does not serve Routly. Before uploading the ZIP, replace that same origin in
all three MCP authorization settings and in the server URL with the deployed API
origin. The API paths are `/v1/mcp`, `/oauth/authorize` and `/v1/oauth/token`.
Check all four URLs.

The public `demo.routly.app` address is the console, not this API endpoint. No public
deployment is confirmed as a complete OAuth target by this package. The maintainer
must verify the chosen installation's `FS_PUBLIC_URL` and all four
MCP/OAuth URLs, including its `/.well-known/oauth-authorization-server` and
`/.well-known/oauth-protected-resource/v1/mcp` documents, against the deployed
release. The console website and deployed API may use separate origins.

Archive the **contents** of `plugin/`, so `plugin.json`, `mcp.json`, `skills/` and
`assets/` sit at the ZIP root. Run OpenAI's automated check against that deployed
origin; the package alone cannot establish a successful check. Provide a real demo
account securely and separately; the package's review prompts do not include account
credentials. The maintainer may also add a recording URL through the secure
submission form.
