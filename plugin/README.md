# The agent surface

Everything that puts this fleet in a conversation sits in this one folder. Claude Code
installs its commands and skills as a plugin; ChatGPT uses its portable Agent Plugins
package with OAuth. Every client reaches the same MCP server, with its own configured
credentials.

```
.claude-plugin/plugin.json   the Claude plugin's name and version
plugin.json                  portable listing and review metadata
mcp.json                     portable MCP/OAuth template for Agent Plugins
.mcp.json                    Claude MCP configuration using a key and $ROUTLY_URL
assets/                      local listing and composer images
commands/                    /fleet-health, /fleet-triage, /fleet-report
skills/routly/SKILL.md      how to read the fifty-two tools and write a report spec
clients/                     ChatGPT, Codex, Cursor, VS Code and desktop guides
```

## Install in Claude Code

```
/plugin install routly --marketplace assettrackhq/routly
```

The marketplace entry lives at [`../.claude-plugin/marketplace.json`](../.claude-plugin/marketplace.json),
where Claude Code expects it, and points back at this folder.

## Other clients

Follow the authentication matrix in [`clients/README.md`](clients/README.md). The
[ChatGPT guide](clients/chatgpt.md) uses OAuth in the Agent Plugins package: no API key
goes in its configuration. Other clients use an API key from Account → API keys (or
`routly key issue <name> --owner <email>`) and the snippets in `clients/`.

Build the ChatGPT submission archive from the **contents** of this folder, so
`plugin.json`, `mcp.json`, `assets/`, `skills/` and `clients/` sit at its root. The
maintainer selects and verifies its public API origin, confirms brand and support
ownership, performs OpenAI's checks and submits it. This folder is not an OpenAI
review or approval.
