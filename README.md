# humanish-mcp

Official zero-dependency **MCP server** and **CLI** for [Humanish™](https://humanishapp.com) — run parallel AI buyer swarms across Desktop (1440px) and Mobile (390px) with Tobii attention heatmaps, narrated Playwright session replays, authenticated SaaS login profiles, and builder-ready FixPackets.

## Cursor / Claude Code / Antigravity MCP Setup

```json
{
  "mcpServers": {
    "humanish": {
      "command": "npx",
      "args": ["-y", "humanish-mcp"],
      "env": {
        "HUMANISH_API_KEY": "hm_live_your_workspace_key",
        "HUMANISH_API_URL": "https://humanishapp.com"
      }
    }
  }
}
```

## CLI Usage

```bash
export HUMANISH_API_KEY="hm_live_your_workspace_key"
npx -y humanish-mcp audit https://app.yourproduct.com/onboarding --min-score 85
```
