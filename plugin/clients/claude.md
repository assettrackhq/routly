# Claude

The Claude app connects to a custom connector over remote MCP from Anthropic's cloud, so the
install has to be reachable from the internet at a public `https://` address on port 443. It
signs in with an API key: where Claude Code reads `ROUTLY_KEY` from the environment, the app
asks for the key once and keeps it encrypted with the connector, sending it as
`Authorization: Bearer`.

Custom connectors work on the Free (one connector), Pro, Max, Ultra, Team and Enterprise plans.
Make a key in the console under Account → API keys, or with
`routly key issue "Claude" --owner owner@example.com`. A key acts as the person who minted it,
with that person's role as it stands at each call, and never past these ten actions whatever the
role: `alerts.read`, `report.run`, `audit.read`, `card.write`, `media.share`, `sd.request`,
`report.save`, `zones.write`, `alerts.write` and `settings.write`. It cannot touch people or
keys, or delete footage. A viewer's key carries only `alerts.read` and `report.run`; an
operator's adds the fleet actions; an owner's carries all ten. Mint the key as the narrowest
person the conversation may act as. The key is one credential for everyone who uses the
connector: on Team and Enterprise everyone reaches Routly with that key's access.

**Personal plans (Free, Pro, Max, Ultra):**

1. Go to the connectors page, click **+ Add**, then **Add custom connector**.
2. Enter the remote MCP server URL, `https://fleet.example.com/v1/mcp` — your install's public
   address, path included — and click **Continue**.
3. Check the name Claude filled in under the URL.
4. Under **Sign-in method** select **API key** — the install also advertises OAuth metadata, so
   Claude may detect OAuth, and it has to be changed. Paste the key and under **Send as** choose
   **Authorization: Bearer** (Claude adds `Bearer` itself).
5. Click **Add**, then start a conversation and open **Connectors** to switch the routly
   connector on for it.

**Team and Enterprise (an Owner sets it up once):**

1. In Organization settings → Connectors, click **Add**, hover over **Custom**, then select
   **Web**.
2. Enter the remote MCP server URL `https://fleet.example.com/v1/mcp` and click **Continue**.
3. Check the name Claude filled in, select **API key**, paste the key, and under **Send as**
   choose **Authorization: Bearer**.
4. Click **Add**. Each member then goes to their connectors page, finds the routly connector
   and clicks **Connect**, and in a conversation opens **Connectors** to switch it on.

The routly tools — from `describe_schema` to `share_clip` — appear in the conversation's tool
list. To change the URL or key later, remove the connector and add it again. To stop Routly
answering for Claude altogether, revoke the key under Account → API keys.
