# Klipsy for AI agents

Connect your AI agent to [Klipsy](https://theklipsy.com) and let it run your social media: schedule and publish posts, read views, likes, comments and shares per post, reply to comments, pause or resume your automations and edit video you uploaded.

This repo gives your agent two things:

- **Klipsy's MCP server**: `https://theklipsy.com/mcp/klipsy`. Sign in with your Klipsy account; there is no key to paste for agents that support sign-in.
- **The Klipsy skill** ([`SKILL.md`](SKILL.md)): how to use the tools well and safely. It covers confirming before posting, previews, TikTok's required choices and the video editing workflow.

## Install

### Claude Code

```bash
/plugin marketplace add TheKlipsy/klipsy-agent
/plugin install klipsy@klipsy
```

Or connect only the server:

```bash
claude mcp add --transport http klipsy https://theklipsy.com/mcp/klipsy
```

Then run `/mcp`, pick `klipsy` and sign in.

### Claude (claude.ai and desktop)

Settings → Connectors → Add custom connector → name it Klipsy, paste `https://theklipsy.com/mcp/klipsy`, click Add and sign in.

### Gemini CLI

```bash
gemini extensions install https://github.com/TheKlipsy/klipsy-agent
```

Gemini CLI opens your browser to sign in to Klipsy on first use.

### Cursor

Create an MCP key in Klipsy (Settings → MCP), then add the server to Cursor's `mcp.json`:

```json
{ "mcpServers": { "klipsy": { "url": "https://theklipsy.com/mcp/klipsy", "headers": { "Authorization": "Bearer YOUR_KLIPSY_MCP_KEY" } } } }
```

### Skills CLI

```bash
npx skills add TheKlipsy/klipsy-agent
```

### Other agents

Any MCP client that speaks streamable HTTP can connect to `https://theklipsy.com/mcp/klipsy`. Clients without sign-in can use a Klipsy MCP key from Settings → MCP, sent as `Authorization: Bearer <key>`.

## Plans

- **Free:** sign in from your agent. Includes 10 live actions a month (publish, schedule, reply). Reading your projects and analytics is not counted.
- **Paid plans:** unlimited actions, MCP keys and video editing from your agent. See [pricing](https://theklipsy.com/pricing).

## What you can ask

- "Which of my posts got the most views last week, and on which platform?"
- "Schedule this caption and image on my Instagram calendar for Friday at 9:00."
- "Reply to the newest comments on my last YouTube video."
- "Cut the silences out of my latest upload and add captions."

Setup guides for each agent: [theklipsy.com/social-media-mcp-server](https://theklipsy.com/social-media-mcp-server).

## License

MIT
