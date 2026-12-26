# Connecting a client

Every client below speaks MCP to one address, `POST /v1/mcp`, and authenticates with an API key.
Make a key in the console under Account → API keys, or with `routly key issue <name>
--owner <email>`. For Claude Code, Codex, Cursor and VS Code, export it as `ROUTLY_KEY`
(`export ROUTLY_KEY=fsk_…`) and paste the snippet for your client; each snippet points at
`http://localhost:5181/v1/mcp` — the default port, `FS_PORT` — so change the URL if your install
is not on your machine. Claude Code, and the plugin, read the address from `ROUTLY_URL`
(`export ROUTLY_URL=https://fleet.example.com`) and fall back to that default when it is unset.
The Claude app differs: it needs no exported variable or file, takes the key in its own
connector dialog, and reaches the install only at a public `https://` address on port 443.

| Client      | Guide                            |
| ----------- | -------------------------------- |
| Claude      | [claude.md](claude.md)           |
| Claude Code | [claude-code.md](claude-code.md) |
| Codex       | [codex.md](codex.md)             |
| Cursor      | [cursor.md](cursor.md)           |
| VS Code     | [vscode.md](vscode.md)           |

In Claude Code the same server also installs as a plugin: run `/plugin marketplace add assettrackhq/routly`, then `/plugin install routly`.
