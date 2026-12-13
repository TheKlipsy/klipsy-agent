# Klipsy for AI agents

Connect your AI agent to [Klipsy](https://theklipsy.com) and let it run your social media: schedule and publish posts, read views, likes, comments and shares per post, reply to comments, pause or resume your automations and edit video you uploaded.

Choose the surface that fits your client:

- **Klipsy's MCP server**: `https://theklipsy.com/mcp/klipsy`. Sign in with your Klipsy account; there is no key to paste for agents that support sign-in.
- **The Klipsy skill** ([`SKILL.md`](SKILL.md)): workflows for planning a week, reporting on results, importing a calendar, publishing, comments and video editing. A server-only connection supplies tools, not these files. Install the skill or provide the standalone `SKILL.md` to your client to use the workflows.
- **[The Klipsy CLI](#klipsy-cli)** (`@klipsy/cli`): a Node.js 24+ command for scripts and terminals. It uses the same hosted server, not a second API.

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

## Klipsy CLI

Use **Node.js 24+**. Once `@klipsy/cli` is published on npm, install it globally or run individual commands with `npx @klipsy/cli`:

```bash
npm install -g @klipsy/cli
klipsy login
klipsy projects
```

**From this checkout**, including before the first public release, use `npm ci --ignore-scripts`, `npm pack`, then `npm install -g ./klipsy-cli-1.0.0.tgz`. The installed CLI has no runtime dependencies. No publish step is needed.

`klipsy login` opens your browser. Sign in to Klipsy and approve **Klipsy CLI**. Free accounts can sign in too. No key, client secret or developer setup is required. If the browser doesn't open, use `klipsy login --no-browser` and follow the link printed to stderr **on the same computer**. The CLI registers a public OAuth client with Klipsy and uses PKCE with a temporary `127.0.0.1` callback. It never reads another agent's credentials.

- `klipsy auth status` reports the local credential source and OAuth expiry without contacting Klipsy or showing tokens.
- Login stores access and refresh tokens in `~/.klipsy/credentials.json` (plaintext; directory `0700`, file `0600` on POSIX). Keep it private. Remote commands automatically refresh expiring access tokens. Sign in again if access is revoked or the refresh token expires (currently 30 days).
- `klipsy logout` removes the local login only. To revoke access server-side, **Settings → MCP → Disconnect all assistants** disconnects all your assistants, not just the CLI.
- **For CI or headless hosts**, inject exactly one of `KLIPSY_MCP_KEY` (Settings → MCP, paid plans) or `KLIPSY_ACCESS_TOKEN` (an existing Klipsy OAuth access token) through a secret manager. It overrides local login and is never saved, refreshed or removed by the CLI. Unset it before browser login. Never put tokens in command arguments, campaign files or source control.

Commands return JSON on stdout. Invalid requests emit JSON on stderr; blocked, refused and uncertain outcomes also exit nonzero. Supply `--file -` for stdin. Replace the example IDs with values returned by Klipsy.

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

`call set_growth_schedule` and `call reconcile_post_target` default to `confirm: false`. Review the preview before passing `--confirm`; reconciliation also needs a verified `remote_id`. `call analyze_video` quotes fresh analysis before charging; it can return cached results or resume a failed analysis without another edit. Other tools not advertised as read-only require `--confirm` **in addition to** any tool-specific fields. A call may spend allowance or publish immediately. The CLI never retries a request automatically. Don't automate `--confirm`. `schedule_post`, `repurpose_video` and `approve_posts` are excluded from raw calls; use the dedicated commands below or an MCP client for draft review.

### One prompt to a week of drafts

Ask your connected assistant: “Prepare next week from my audience questions and past results. Find answers in my videos, write a different caption for each destination and save the week for my review. Don't publish.”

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

Each row needs a calendar-local `date` and `time`, explicit `account_ids` and the intended content. Optional fields include `row` (unique positive number), `account_settings`, `ai_generated`, and either `media_id` or `studio_video_id`. Put additional `schedule_post` fields advertised by `klipsy tools` in the row's `args` object. See [Publishing](skills/klipsy/references/publishing.md) for per-account choices. The CLI never activates a calendar, edits an existing post or substitutes a time. The read-only dry run checks the publishing calendar, accounts, rules, conflicts and allowance. A nearby booking blocks the batch pending review.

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
- **Paid plans:** unlimited actions, MCP keys and video editing from your agent. See [pricing](https://theklipsy.com/pricing).

## What you can ask

- "Review my available history and draft next week's content plan. Don't schedule anything."
- "Compare the last two complete weeks by platform. Suggest three experiments."
- "Read my weekly calendar CSV. Check the Ready rows for conflicts and show me the cost before previewing."
- "Which of my posts got the most views last week, and on which platform?"
- "Schedule this caption and image on my Instagram calendar for Friday at 9:00."
- "Reply to the newest comments on my last YouTube video."
- "Cut the silences out of my latest upload and add captions."

Setup guides for each agent: [theklipsy.com/social-media-mcp-server](https://theklipsy.com/social-media-mcp-server).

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
