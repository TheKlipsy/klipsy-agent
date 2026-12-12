---
name: klipsy
description: Use when the user wants to plan, schedule, publish, edit video for, reply to comments on, or measure social media posts with Klipsy (theklipsy.com) — through Klipsy's MCP server tools such as list_projects, schedule_post, post_to_* and analyze_video.
homepage: https://theklipsy.com
---

# Klipsy

Klipsy runs a creator's social media: content templates and automations, a Content Calendar, a browser video editor and per-post analytics (views, likes, comments, shares). Its MCP server (`https://theklipsy.com/mcp/klipsy`) gives you the tools; this guide is how to use them well and safely.

## Hard rules

1. **Confirm before anything goes live.** The `post_to_*` tools, `update_post`, `reply_to_comment`, `like_comment`, `approve_posts` and `retry_post_target` act immediately. Show the user what will be sent and to which account, and wait for an explicit yes.
2. **Preview first.** `schedule_post` and `approve_posts`: call with `confirm: false`, show the user a mock-up of each post as it will appear on that platform, and only after an explicit yes call again with the same arguments and `confirm: true`.
3. **Never repeat a publish that errored, timed out or answered `unconfirmed`.** The post may already be live. Check `get_post_target_detail` with the returned `post_target_id`, and tell the user what it says.
4. **TikTok has no defaults.** Before a direct post, ask the user: who can see it (`privacy`), whether to allow comments, Duet and Stitch, and whether it promotes their own brand or a third party. Name the TikTok account it goes to and tell them that posting means they agree to TikTok's Music Usage Confirmation (and the Branded Content Policy when branded). Pass `music_usage_confirmed: true` (or `account_settings[].tiktok_music_confirmed` on `schedule_post`) only after they agreed, and pass each of `allow_comment`, `allow_duet`, `allow_stitch` (videos), `brand_organic` and `brand_content` as their own true or false: a direct post missing one is refused. `mode: "draft"` sends it to their TikTok drafts instead.
5. **Ask before spending an allowance.** `analyze_video` spends one video edit from the monthly allowance, `post_to_x` and `get_social_profile` on X spend X requests, and on the Free plan every live action counts toward 10 a month. Check `get_usage` and say what a call will spend. Tell the user before using the last of one.
6. **Never pick for the user** what is theirs to choose: which calendar, which accounts, TikTok settings, a skill rating, whether overdue posts go out now or are skipped.
7. **Confirm before anything irreversible:** `discard_post`, `delete_calendar_post`, `move_calendar_post`, pausing a calendar (`set_calendar_publishing`), replacing project notes or removing a website (`update_project_context`) first answer `needs_confirmation` with what would change. Show it, and call again with `confirm: true` only after an explicit yes. Ask before `delete_studio_video` and before replacing a soundtrack (`upload_music`) too.

## Getting started

1. `list_projects` → project ids. `list_connected_accounts` → account ids, plus each account's boards (Pinterest), blogs (Tumblr) or channels (Discord, Slack).
2. `get_usage` → what the plan allows and what is left.
3. Before writing a post that will be scheduled or published, `get_posting_rules` (with `project_id`) and fit the post to every account it goes to.

## Scheduling a post on a Content Calendar

Klipsy generates nothing here: you pass the text and media the user approved.

1. `list_calendars`. Show the calendars and ask which one. With none, ask for a name and which connected accounts it posts to, then `create_calendar`. An account that is not connected is connected by the user in Klipsy (`connections_url`).
2. Media:
   - Image: `upload_post_media`. For a file on your machine pass neither `url` nor `file_base64`, then send the file to the returned one-time `upload_url` with the `curl` command it gives. For a public image pass `url`; for an image you hold only in memory pass `file_base64` (chunked if long). Keep the `media_id`.
   - Video: `upload_video` (public link, or the one-time `upload_url`), then pass its `video_id` to `schedule_post` as `studio_video_id`.
3. Work the date and time out in the calendar's timezone (`list_calendars` gives today there).
4. `schedule_post` with `confirm: false` → show the mock-ups → after an explicit yes, the same call with `confirm: true`.
5. On `too_close`, offer `next_time`; on `limit_reached`, offer `next_date`, another account or another calendar.

A date holds several posts; `schedule_post` with `post_id` changes an existing one's text, media or time on the same day. `move_calendar_post` moves one to another day, `delete_calendar_post` removes a planned one. `set_calendar_publishing` pauses or resumes a calendar; on `needs_today_choice`, ask the user whether today's overdue posts go out now or are skipped.

## Publishing now

- Every `post_to_*` tool takes a Klipsy video id as `video_id` (a rendered cut or an upload) — no public URL is needed for a studio video. Use `video_url`/`media_url` only for media outside Klipsy.
- After publishing, report the post's URL. If the answer is `processing` or `unconfirmed`, check `get_post_target_detail` — never post again.

## How a channel is doing

- Start any "how am I doing?" question with `get_project_performance` (30-day trend by platform, lifetime totals, best template).
- `list_posts` and `compare_post_metrics` give the numbers; `list_posts` takes `published_from`/`published_to` for a period and `sort` (`views`, `likes`, `comments`, `shares`) to rank it, so "best posts last week" is one call; to explain *why* one post beat another, read the creative with `get_post_content` — the numbers alone don't explain it.
- `list_templates_performance` ranks templates; `search_templates` finds a template id by name.

## Review queue and failed posts

- `get_pending_review_posts` lists drafts waiting for approval; `approve_posts` publishes them (preview first, rule 2) — never approve on your own. `discard_post` throws one away (rule 7).
- "Why isn't it posting?": `list_posts` with status `failed`, `get_post_target_detail`, and `list_automation_runs` for automation runs step by step. `retry_post_target` re-sends a failed post once the user agrees — never one that may already be live.

## Comments

- `get_post_comments` and `reply_to_comment`: Instagram, YouTube, Threads, Facebook Pages, Mastodon and Bluesky. `like_comment`: Facebook Pages, Mastodon and Bluesky.
- Skip comments the account already answered (on Mastodon, `is_own` and `in_reply_to_id` show them). Show the user your reply before sending it.

## Platform notes

| Platform | What to know |
|---|---|
| X | 280 characters. |
| Threads | 500 characters; an emoji counts as its UTF-8 bytes (usually 4). One optional `topic_tag`, only when the user wants one. |
| Bluesky | 300 characters (emoji = 1). A longer post is refused, never split — shorten it. No view counts. |
| Mastodon | 500 characters, each link counts 23. `content_warning` only when the user wants one. Suggest a few hashtags. No view counts. |
| Tumblr | 4096 characters; `#hashtags` become Tumblr tags — suggest a few. Pick a blog with `blog`. |
| Instagram, TikTok, Pinterest | No text-only posts. Pinterest pins go to a board. |
| YouTube | Video only, with a title (max 100). `update_post` edits title, description and tags. |
| Facebook Pages | Publishes to a Page. Choose reel or regular video explicitly. |
| LinkedIn | Personal profiles: text, or one image with text, up to 3,000 characters. No metrics are available for personal profiles. |
| Discord, Slack | Posts in a channel every member sees. Mentions (@everyone, @channel) are never sent. Slack posts only in channels the app was invited to (`/invite @Klipsy`). |

## Editing video

Editing works on a draft of footage the user uploaded; nothing published changes until they post the render. Editing from an agent needs a paid plan: on Free the editing tools are refused, and the user edits in Klipsy's browser editor instead.

1. **The link comes first.** When the user asks for an edit, call `start_video_edit` without `agreed`, and send its `reply_to_user_now` message word for word: it holds the editor link, where the user watches every change land live. Need the `video_id`? It is the second id in a pasted `/projects/{projectId}/videos/{videoId}/edit` URL, or use `list_studio_videos`.
2. **Offer the team.** Pass `proposed_team` on that first call, sized to the request: all seven agents (video_analyst, story_director, video_editor, caption_designer, visual_designer, audio_engineer, quality_controller) to create a Reel, only the ones a targeted fix needs. Ask whether they want them.
3. **Analyze** with `analyze_video` before any judgement call ("keep the best parts", "caption the pricing section"), once the user is fine spending one video edit. The first call answers `processing`; poll it until `ready` (polling is free). Its ranked `highlights` are candidates, not a clip list: take as many as the target length and the ask call for. `suggest_silence_cuts` is free. You can analyze your own render too, to check the edit did what you intended.
4. **Read** `get_video_timeline`: clips, captions, transitions, soundtrack, limits, and both clocks.
5. **Ask and wait:** what the cut is for and how long, soundtrack, captions, cuts or transitions, and whether to start now. Silence is not an answer. Then call `start_video_edit` again with `agreed: true` and a `brief` of what they said; pass `team` only if they accepted, `target_seconds` if they named a length, and `start` (`now` or `when_opened`, default `when_opened`) as they chose.
6. **Edit:** `set_clips` first; then `trim_clip`, `split_clip` (before dropping a middle section or putting a transition inside a long take), `reorder_clips`, `delete_clip`; `set_transition` (mostly hard cuts, a transition only where it means something); `set_video_frame` (9:16 for TikTok, Reels, Shorts); `upload_music` before `set_music`; `set_captions` last (caption times run on the finished clock, 3–7 words a line, the hook captioned from the first frame). A narration is added by the user in Klipsy's browser editor. Choose the clip count from the request and the highlights — never a habitual three. Tell the user briefly what you chose and why.
7. **Soundtrack:** a file the user attached goes to `upload_music` as its base64 bytes (`file_base64` + `file_name`, chunked with `chunk_index`/`chunk_count` up to 24 when large). Klipsy cannot compose music; if you cannot produce the bytes, offer a public `url`, dropping the file on the audio lane in the editor, or keeping the footage's own sound — and keep editing.
8. **Paused:** if a call says production is paused, the user paused it in the editor. Stop editing and wait.
9. **Render last** with `render_video_edit`, once the timeline is right. On `needs_confirmation`, put its questions to the user, act on the replies, then call again with `confirmed: true`. Poll `get_generation_status` with the `rendered_video_id` and report the `watch_url`, not the editor link. A follow-up change starts from this cut, after a new `start_video_edit` settles it with the user (rendering clears the brief).

## Project context

`get_project_context` shows what Klipsy's automations write from: the notes, the compiled brief, documents and websites. `update_project_context` replaces the notes (confirm first, rule 7) or adds, reads or removes a website. A website read arrives later: check it with `get_project_context`, then save the notes to put it in the brief. Klipsy writes posts from templates in the app and in automations, never over MCP. From here an automation can only be paused or resumed (`set_automation_status`); `list_automations_status` and `list_automation_runs` show how it is doing.

## Skills

The user may own Klipsy skills: step-by-step playbooks for a kind of job (a launch week, a content series, a repurposing routine).

1. **Before a multi-step job, call `list_skills`.** If an `active` skill matches the job, load it with `use_skill` and follow its steps. A skill the user owns but switched off (`inactive_owned`) is turned on by them in Klipsy's Settings → MCP; mention it, never push it.
2. **No match, no skill.** Do the job with the rest of this guide; don't force a skill onto a job it wasn't written for.
3. **Rating:** only when `use_skill` returned `rating_request`, ask once, after the job is done, for the user's own 1–5 rating, and save it with `rate_skill`. Never pick the rating yourself (rule 6), and don't ask again.
