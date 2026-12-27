# Connecting a client

Every client below speaks MCP to one address, `POST /v1/mcp`. The **ChatGPT app** uses
OAuth and an explicit **Read only** or **Read and change** grant; each grant acts as its
own signed-in Routly user. **Claude, Codex, Cursor and VS Code** use an API key. Make a
key in the console under Account → API keys, or with `routly key issue <name> --owner
<email>`, and exercise the same care with it: it acts as that person, up to their role's
action set. For Claude Code, Codex, Cursor and VS Code, export it as `ROUTLY_KEY`
(`export ROUTLY_KEY=fsk_…`) and paste the snippet for your client; each snippet points at
`http://localhost:5181/v1/mcp` — the default port, `FS_PORT` — so change the URL if your
install is not on your machine. Claude Code, and the plugin, read the address from
`ROUTLY_URL` (`export ROUTLY_URL=https://fleet.example.com`) and fall back to that default
when it is unset. The Claude and ChatGPT apps differ: they reach the install at a public
HTTPS address. Claude takes the key in its connector dialog; ChatGPT never needs it and
opens Routly's consent page instead.

| Client       | Authentication | Guide                            |
| ------------ | -------------- | -------------------------------- |
| ChatGPT app  | OAuth          | [chatgpt.md](chatgpt.md)         |
| Claude       | API key        | [claude.md](claude.md)           |
| Claude Code  | API key        | [claude-code.md](claude-code.md) |
| Codex        | API key        | [codex.md](codex.md)             |
| Cursor       | API key        | [cursor.md](cursor.md)           |
| VS Code      | API key        | [vscode.md](vscode.md)           |

In Claude Code the same server also installs as a plugin: run `/plugin marketplace add
assettrackhq/routly`, then `/plugin install routly`.

## The Routly plugin package for ChatGPT

The root [plugin.json](../plugin.json), [mcp.json](../mcp.json) and [assets](../assets)
form the portable [Agent Plugins](https://agent-plugins.org/) package OpenAI's
[submission guide](https://developers.openai.com/plugins/deploy/submission) describes,
alongside the existing `.claude-plugin/` marketplace files. They contain the listing
texts and five positive and three negative review cases. `mcp.json` is a deployment
template with `auth.type: oauth` and `client.mode: cimd`; the maintainer must choose and
verify the installation's public API origin before submission. The existing `.mcp.json`
remains the separate, key-based Claude CLI configuration.

The package and these instructions are not an OpenAI approval or a claim that the review
cases have run live. The maintainer supplies verified-organisation details and reviewer
credentials, deploys a public installation, configures its domain-verification challenge,
and performs OpenAI's own checks and submission.
