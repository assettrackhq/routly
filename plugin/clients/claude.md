# Claude

The Claude app connects to a custom connector over remote MCP from Anthropic's cloud, so the
install has to be reachable from the internet at a public `https://` address on port 443. It
signs in with an API key: where Claude Code reads `ROUTLY_KEY` from the environment, the app
asks for the key once and keeps it encrypted with the connector, sending it as
`Authorization: Bearer`.

Claude custom connectors work on the Free (one connector), Pro, Max, Ultra, Team and Enterprise
plans; on Team and Enterprise an Owner adds the connector under Organization settings →
Connectors, and on a personal plan to the connectors page.

1. Make a key in the console under Account → API keys, or with
   `routly key issue "Claude" --owner owner@example.com`, and give it the actions the
   conversation needs. The key is one credential for everyone who uses the connector: on a team
   plan each person reaches Routly with that key's access.
2. Go to the connectors page, click **+ Add**, then **Add custom connector**.
3. Enter the remote MCP server URL, `https://fleet.example.com/v1/mcp` — your install's public
   address, path included — and click **Continue**.
4. Check the name Claude filled in under the URL.
5. Under **Sign-in method** leave **API key**, paste the key, and under **Send as** choose
   **Authorization: Bearer** (Claude adds `Bearer` itself).
6. Click **Add**, then start a conversation and open **Connectors** to switch the routly
   connector on for it.

The routly tools — from `describe_schema` to `share_clip` — appear in the conversation's tool
list. To change the URL or key later, remove the connector and add it again. To stop Routly
answering for Claude altogether, revoke the key under Account → API keys.
