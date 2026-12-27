# Routly in the ChatGPT app

Routly signs you in with OAuth instead of an API key. ChatGPT opens Routly's consent
page, where **Read only** or **Read and change** sets what that one connection may do.
Your Routly role still applies; allowing writes never gives you a permission your role
does not have.

## Before you start

- Use Routly on a public HTTPS URL. ChatGPT cannot connect directly to `localhost` or
  a private network. OpenAI's supported alternative is a
  [Secure MCP Tunnel](https://help.openai.com/en/articles/12943352-connecting-custom-mcp-servers-in-chatgpt).
- ChatGPT's custom MCP connections are available on **Business, Enterprise and Edu**
  workspaces, on the web. OpenAI restricts creation to workspace admins/owners; on an
  Enterprise/Edu workspace an authorised developer may also create a connection. Its
  [custom MCP server guide](https://help.openai.com/en/articles/12943352-connecting-custom-mcp-servers-in-chatgpt)
  is the authority for eligibility and the current menu labels.
- On a personal Free, Plus, Go or Pro plan you cannot add this custom server. Install
  a published ChatGPT plugin from the directory instead; Routly's directory listing is
  a separate submission step. A personal plan can also use [Codex](codex.md) with an API key.
- Your install sets `FS_PUBLIC_URL` to its public HTTPS origin, such as
  `https://fleet.example.com`, not an internal address. It must also retain the same
  `FS_OAUTH_SIGNING_KEY` across restarts, or its refresh tokens become invalid.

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
such as requiring confirmation before a write, still apply.

To remove access, open **Settings → Connected apps** in Routly and choose **Disconnect**
for ChatGPT. This revokes that connection's tokens. The Connected apps section is being
added alongside the initial OAuth release; until it appears, the installation owner can
leave Read and change unselected when granting access. Disconnecting in ChatGPT alone
removes its workspace connection; it need not revoke an already-issued Routly token.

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

The answer carries `error`, `code` and `hint`. `READ` means this connection was granted
Read only; reconnect with Read and change if writes are required. `KEY_SCOPE` or `ROLE`
means the OAuth grant or your Routly role does not include that operation; an owner can
change the person's role. `EXPIRED` means a session needs another sign-in. `MCP` means
the URL's transport is wrong: use the public HTTPS `/v1/mcp` endpoint, not a browser's
streamable transport advertised beside a local daemon.
