# Klipsy Agent

**Klipsy Agent is the social media agent for [Klipsy](https://theklipsy.com/).** Connect the assistant you already use to plan posts, turn uploaded videos into clips, schedule content, reply to comments and see what worked across your social accounts.

For example, ask for a week of posts based on questions your audience actually asked. Your assistant writes a different caption for each account. Klipsy checks the dates, media and publishing rules, then gives you a private review link. **Saving drafts does not schedule or publish them.**

## Quick start

Choose your assistant or the terminal. You don't need both.

### Connect your assistant

1. Sign in to [Klipsy](https://theklipsy.com/) and create or select a project. Connect the social accounts you want to use. For scheduling, add them to a Content Calendar and check its time zone.
2. In your assistant, add a remote **MCP** server named `Klipsy` with the URL `https://theklipsy.com/mcp/klipsy`. Sign in when prompted. For a plugin or client-specific commands, see [Install](#install). You don't need Node.js or the CLI to use an assistant.
3. Try this read-only request:

   > List my Klipsy projects, connected accounts and calendars. Show the time zone and whether publishing is enabled. Don't change anything.

If you see the expected accounts, you're connected. If a tool is missing, check the selected account, plan and available tools before continuing. Some workflows require the corresponding hosted tools to be available.

### Install from npm

With [Node.js 24+](https://nodejs.org/en/download) and npm, install [**`@klipsy/cli`**](https://www.npmjs.com/package/@klipsy/cli) from any directory. No Git clone is needed.

```bash
npm install -g @klipsy/cli
klipsy --version
klipsy login
klipsy projects
```

`klipsy login` opens your browser to sign in to Klipsy. `klipsy projects` lists your projects as JSON without changing anything. Copy a project ID into the [read-only examples](#read-only-commands).

To see the available commands without installing globally or signing in, run `npx @klipsy/cli --help`.

## What you can ask

| Goal | Example prompt |
| --- | --- |
| Plan a week | “Use comments from my three latest Threads posts and last month's results. Write three Threads posts and two LinkedIn posts for next week. Suggest times, explain each choice and save a private campaign for review. Don't schedule it.” |
| Find a video clip | “Find my product demo in Studio. Suggest two 30-second vertical clips with strong openings. Show the timestamps and why you chose them. Ask before spending edits or rendering.” |
| Check a schedule | “Check the Ready rows in my calendar CSV against existing bookings and daily limits. Show conflicts and the preview cost first.” |
| Prepare a first comment | “Draft a Facebook Page post for Friday at 9 AM in the calendar's time zone. Put the event link in the first comment, five minutes after publication. Show both before scheduling.” |
| Reply to your audience | “Read the latest comments on my YouTube video and draft replies to the questions. Don't send them yet.” |
| Learn from results | “Compare the last two complete weeks. Which posts got the most comments? Separate missing data from zero and suggest one experiment.” |
| Check an uncertain publication | “Check whether yesterday's post actually went live. Show me the evidence before linking a match. Don't repost it.” |

**Where to review:** Open the returned link or **Content Calendar → Review assistant campaigns**. Check each destination, caption, video and local time. You can edit a YouTube title, description and visibility, exclude a draft, or approve only the posts you want. Approval adds those posts to the calendar. Its publishing and final review settings still apply. TikTok campaigns deliver to your inbox for you to finish in TikTok, not directly to the public feed.

**What needs approval:** Ask your assistant to show the exact content and destination before scheduling, publishing or sending replies. Approve the [video analysis cost](#repurpose-an-uploaded-video) separately from rendering the clips. For example, a 42-minute source uses three edits; making more clips from that analysis uses no additional edits. See [Plans](#plans) for action limits.

## Install

Choose the setup that fits how you work:

| Component | What it does |
| --- | --- |
| **Hosted MCP server** | Connects an assistant to your Klipsy account. Use the remote URL above; there's no local server to run. |
| **[Klipsy skill](SKILL.md)** | Gives the assistant step-by-step workflows for planning, approval and recovery. A server-only connection provides the tools but not these instructions. Use a bundled plugin below or install the skill alongside the connection. |
| **[Klipsy CLI](#install-from-npm)** | Runs the same hosted tools from a terminal or script. It's optional and doesn't generate captions by itself. |

[Client setup guides](https://theklipsy.com/social-media-mcp-server) · [Terminal installation](#install-from-npm)

### Claude Code

Run these two commands inside Claude Code to install the plugin:

```text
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

To add just the workflow instructions to a compatible assistant, run:

```bash
npx skills add TheKlipsy/klipsy-agent
```

Connect the hosted MCP server separately. For clients that take a single skill file, use the standalone [`SKILL.md`](SKILL.md).

### Other agents

Any MCP client that speaks streamable HTTP can connect to `https://theklipsy.com/mcp/klipsy`. Clients without sign-in can use a Klipsy MCP key from Settings → MCP on a paid plan, sent as `Authorization: Bearer <key>`. Keep keys in private client settings, never in a shared repository or prompt.

## Klipsy CLI

The [npm package](https://www.npmjs.com/package/@klipsy/cli) has no runtime dependencies. See [Install from npm](#install-from-npm) for the quickest setup.

### Run from source

To try unreleased changes without replacing your installed CLI, use Git, Node.js 24+ and npm:

```bash
git clone https://github.com/TheKlipsy/klipsy-agent.git
cd klipsy-agent
npm ci --ignore-scripts
npm run build
node dist/cli/klipsy.js --help
```

From the repository root, replace `klipsy` with `node dist/cli/klipsy.js` in the examples below.

### Sign in and sign out

`klipsy login` opens your browser. Sign in to Klipsy and approve **Klipsy CLI**. Free accounts can sign in too. No key, client secret or developer setup is required. If the browser doesn't open, use `klipsy login --no-browser` and follow the link printed to stderr **on the same computer**. The CLI registers a public OAuth client with Klipsy and uses PKCE with a temporary `127.0.0.1` callback. It never reads another agent's credentials.

- `klipsy auth status` reports the local credential source and OAuth expiry without contacting Klipsy or showing tokens.
- Login stores access and refresh tokens in `~/.klipsy/credentials.json` (plaintext; directory `0700`, file `0600` on POSIX). Keep it private. Remote commands automatically refresh expiring access tokens. Sign in again if access is revoked or the refresh token expires (currently 30 days).
- `klipsy logout` removes the local login only. To revoke access server-side, **Settings → MCP → Disconnect all assistants** disconnects all your assistants, not just the CLI.
- **For CI or headless hosts**, inject exactly one of `KLIPSY_MCP_KEY` (Settings → MCP, paid plans) or `KLIPSY_ACCESS_TOKEN` (an existing Klipsy OAuth access token) through a secret manager. It overrides local login and is never saved, refreshed or removed by the CLI. Unset it before browser login. Never put tokens in command arguments, campaign files or source control.

### Read-only commands

Commands return JSON on stdout. Invalid requests emit JSON on stderr. Blocked, refused, failed, uncertain, unconfirmed or duplicate outcomes exit nonzero. **Inspect the result, don't automatically retry a write.** Replace `PROJECT` with an ID from `klipsy projects` and choose a completed reporting date within your available history.

```bash
klipsy projects
klipsy accounts --project-id PROJECT
klipsy calendars --project-id PROJECT
klipsy usage
klipsy analytics weekly --project-id PROJECT --end 2026-12-12
klipsy tools
klipsy call list_posts --args '{"project_id":"PROJECT","status":"published"}'
```

`--end` is the last **completed reporting day**, inclusive. Weekly analytics compares two seven-day windows of daily changes; incomplete or unsupported counters are `null`. `tools` returns the authenticated server's live schemas. `call TOOL --args JSON` (or `--file FILE`) checks the argument names against them. Try `klipsy call get_growth_plan --args '{"project_id":"PROJECT"}'` for a read-only plan.

### Calling tools directly

Use `--file -` to read JSON from stdin. `call set_growth_schedule` and `call reconcile_post_target` default to `confirm: false`. Review the preview before passing `--confirm`; reconciliation also needs a verified `remote_id`. `call analyze_video` quotes fresh analysis before charging; it can return cached results or resume a failed analysis without another edit.

Other tools not advertised as read-only require `--confirm` **in addition to** any tool-specific fields. A call may spend allowance or publish immediately. Don't automate `--confirm`. Raw `call` excludes `schedule_post`, `approve_posts`, `repurpose_video`, `convert_video` and `prepare_campaign`. Use the dedicated workflows below or review pending posts in Klipsy.

### One prompt to a week of drafts

The [strategy workflow](skills/klipsy/references/content-strategy.md) uses your assistant for writing, not a background Klipsy generation subscription. The optional Monday schedule saves evidence; writing requires an active or scheduled assistant. CLI clients can gather the brief and hand back the assistant's drafts:

```bash
klipsy growth brief --project-id PROJECT --calendar-id CALENDAR
# Optional: add --targets TARGET1,TARGET2 for one live comment page per target (up to five).
klipsy growth simulate --file drafts.json
# Only when asked to save a private review:
klipsy growth save --file drafts.json
klipsy growth results --calendar-id CALENDAR --campaign-id CAMPAIGN
```

`drafts.json` is different from a scheduling batch. It contains `calendar_id`, `name` and `posts` (up to 28 over seven local dates). For example:

```json
{"calendar_id":"CALENDAR","name":"Sizing questions","posts":[
  {"account_id":"ACCOUNT","date":"2027-01-04","time":"10:00","text":"Between sizes? Which fit do you prefer?","reason":"Baseline question","experiment":"Opening style","variant":"Question"}
]}
```

Use a future date and real account. Optional `studio_video_id` references a finished video; `options` holds destination choices. In **Content Calendar → Review assistant campaigns**, inspect the video and rationale, edit captions and times, then approve individual rows or all ready posts. Nothing is scheduled by `growth save`. Check results near 48 hours; missing metrics aren't zero. Don't also import the same week into the scheduling workflow.

`klipsy convert --video-id VIDEO --platform instagram` previews a fitted MP4. Review the storage estimate and destination, then only after approval repeat with `--confirm --preview-id PREVIEW`. Reuse the returned render when ready. Conversion does not spend analysis edits or publish.

### Import, review and schedule

```bash
klipsy import csv --file weekly.csv --project-id PROJECT --calendar-id CALENDAR \
  --map '{"Threads":["ACCOUNT"]}' > week.json
klipsy campaign dry-run --file week.json
```

Import runs offline. It separates eligible `rows` from `review` and `skipped`, preserves CSV record numbers and maps exact channel names only. Check the [CSV format](#optional-offline-helpers), fill missing local times and account IDs, and resolve issues before proceeding. `Ready` is not approval. You can also write the campaign JSON directly:

```json
{
  "project_id": "PROJECT",
  "calendar_id": "CALENDAR",
  "rows": [
    {"date":"2028-01-17","time":"10:00","account_ids":["ACCOUNT"],"caption":"First look at our winter menu."}
  ]
}
```

Each row needs a calendar-local `date` and `time`, explicit `account_ids` and the intended content. Optional fields include `row` (unique positive number), `account_settings`, `ai_generated`, and either `media_id` or `studio_video_id`. Put additional `schedule_post` fields advertised by `klipsy tools` in the row's `args` object. See [Publishing](skills/klipsy/references/publishing.md) for per-account choices.

The CLI never activates a calendar, edits an existing post or substitutes a time. The read-only dry run checks the publishing calendar, accounts, rules, conflicts and allowance. When the server provides daily limits, the CLI counts both existing bookings across calendars and proposed rows for each account and date before spending preview actions. A nearby booking blocks the batch pending review.

```bash
# Only after permission to spend the preview actions:
klipsy campaign preview --file week.json --state week.klipsy-state.json
# Stop. Show every returned preview and obtain explicit approval for the whole set.
klipsy campaign approve --file week.json --state week.klipsy-state.json --approval HASH
# After interruption or uncertainty, inspect progress before doing anything else:
klipsy campaign resume --file week.json --state week.klipsy-state.json
```

Each successful preview and each confirmation costs one action on Free. Preview does **not** reserve slots. Only `needs_approval` returns an `approval` digest; pass it as `HASH` after approval of those exact rows. The digest binds the input to the previews, not the identity of the approver. To approve a subset, select it **before** previewing. Scheduled is not published.

For [native replies](skills/klipsy/references/scheduling.md), add `follow_ups` directly to a row. Budget an additional action per attempted reply. When `approval_input` is `stdin`, retain the full preview JSON in memory, review every reply and delay, and after explicit approval supply that JSON on stdin to `klipsy campaign approve --file week.json --state week.klipsy-state.json --approval -`. **Do not pipe preview directly into approval.** The CLI verifies and sends each `follow_up_token` only for its exact row. It never writes those tokens to the journal or takes them in command arguments.

Keep the original JSON and the **same** private `--state` path. The journal contains hashes, row numbers, UTC times, statuses and saved IDs, not captions or bearer credentials. The CLI checkpoints before sending each confirmation and stops at the first refusal or unknown outcome. `resume` never schedules. After a definitive refusal, resolve the cause and preview the outstanding rows again with the same state.

After an uncertain write, inspect the calendar with the owner. **Only after verifying the actual post, content and accounts**, add `--link ROW=POST_ID` to `campaign resume` to record that saved ID locally. It must still be planned at the original date and time. A matching time alone is not proof. If you can't verify the outcome, stop. Never discard the journal, replay the campaign or run concurrent copies with different state paths. After a hard crash check no other process is using the journal before removing a stale `.lock` or `.next` file.

### Repurpose an uploaded video

```bash
klipsy repurpose --video-id VIDEO --args '{"count":2,"duration_seconds":30}'
# Only after approval of a new analysis:
klipsy repurpose --video-id VIDEO --args '{"count":2,"duration_seconds":30}' --confirm-analysis --analysis-quote-id QUOTE
# Only after approval of the proposed clips:
klipsy repurpose --video-id VIDEO --args '{"count":2,"duration_seconds":30}' --confirm --preview-id PREVIEW
```

This requires MCP video editing. On `needs_analysis_confirmation`, show the quoted duration, cost and remaining allowance and wait for approval. A fresh analysis uses one video edit per started 15 minutes of source footage. We recommend 15 minutes or less for one edit. A 42-minute upload uses three edits, even for multiple clips. Use the returned `analysis_quote_id` only for the approved quote. For `klipsy call analyze_video`, request the quote without `--confirm`, then add its `analysis_quote_id` to the same arguments and pass `--confirm` after approval.

If `processing`, wait `retry_after_seconds` and request the same preview again without any confirmation fields or `force`. At `needs_confirmation`, review the suggested clips before passing the returned `preview_id` and unchanged options with `--confirm`. Queued renders are not publications. Inspect each `rendered_video_id` using `klipsy call get_generation_status --args '{"kind":"studio_video","generation_id":"ID"}'`. Don't retry an uncertain request blindly.

## Plans

- **Free:** sign in from your agent. Includes 10 MCP actions a month. A successful scheduling preview and confirmation use two actions together. Reading your projects and analytics is not counted.
- **Paid plans:** unlimited MCP actions, MCP keys and video editing from your agent. Video edits, storage and platform quotas are separate. Check `klipsy usage` or [pricing](https://theklipsy.com/pricing).
- **Your assistant:** writing uses your connected assistant and its own plan. The CLI and skill do not include a separate writing model.

## Optional offline helpers

The skill works without Node. Clients with local execution can run these commands from the repository root with Node.js 24+, without installing packages. They read stdin and print JSON. They never sign in, upload files, schedule or publish.

```bash
node skills/klipsy/scripts/klipsy.ts calendar < weekly-content-calendar.csv
node skills/klipsy/scripts/klipsy.ts batch < selected-rows.json
node skills/klipsy/scripts/klipsy.ts check < proposed-post.json
node skills/klipsy/scripts/klipsy.ts report 2026-12-12 < performance.json
```

- **calendar** reads the [weekly planner](https://theklipsy.com/social-media-content-calendar) export (`Date,Channel,Caption,Status`, optional `Time`). Only `Ready` rows can become preview candidates. Resolve anything marked `review` with the owner.
- **batch** takes one `calendar` entry, `usage`, `rules` and selected `rows` with explicit times and account IDs. See [Scheduling](skills/klipsy/references/scheduling.md) for the input and confirmation sequence. It prepares preview arguments only. The agent must show the server previews and wait for approval.
- **check** takes `rules` from `get_posting_rules` with a project ID and `post` containing the proposed calendar arguments. It flags per-account content problems. The server makes the final decision.
- **report** takes the structured `get_project_performance` result and the last completed day to include. It compares two consecutive seven-day periods. `null` means unavailable, not zero.

## Maintaining the skill

Edit [`skills/klipsy/SKILL.md`](skills/klipsy/SKILL.md) and its adjacent `references/` files. `npm run build:skill` bundles them into the standalone root skill for Gemini and single-file clients. Keep both forms in the release.

Run `npm ci` and `npm run check` for strict types, client manifests, offline examples, simulated OAuth and tool calls, and an offline install of the actual npm tarball. These checks don't run a model or use a live account. When the server changes, pipe the complete unpaginated `{ "tools": [...] }` listing for a non-admin user with Studio uploads into `npm run sync:contract` and review the diff. The snapshot stores only names, argument lists and read-only hints.

To prepare a CLI release, confirm npm publishing rights for `@klipsy/cli` and an unused version. Run the checks above, then `npm pack` and inspect the contents. The package targets public access on npm; publishing is a separate maintainer action, never part of the checks.

## License

MIT
