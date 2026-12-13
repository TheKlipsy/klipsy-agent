## Video editing

### Find and reuse media

Search `list_studio_videos` with `project_id`, `query` and optional `platform` for the destination. Follow `next_before_id` as `before_id` even across empty pages until the requested match or end. Match excerpts use cached analysis only. Inspect `file.blockers`, MIME type and bytes; an empty list is not provider approval. Offer a shorter or MP4 render for a known incompatibility and recheck the finished file. Never silently change the crop or destination.

For a local file with a known SHA-256, `upload_video` accepts `reuse_sha256` to reuse an identical master in the same project. On `reused`, inspect its timeline before changing it. Omit for an independent upload. Sources must be owned footage, up to 500 MB and 60 minutes; no YouTube downloads. Each manual render is at most 15 minutes.

### Adapt a video to an account

On a compatible video destination with a format or size problem, check editing access and preview `convert_video` with the owned `video_id`, actual `platform` and `confirmed: false`. Explain the fit, padding, duration and storage estimate. No analysis edits are used. Wait for explicit approval before sending `confirmed: true` with the exact `preview_id`, source and platform. Reuse a `ready` cut; for `queued` check `get_generation_status` with `kind: "studio_video"` and the returned `rendered_video_id` as `generation_id`. A failed conversion isn't a publishable asset. Recheck the finished cut for the destination; never overwrite the original or publish on conversion consent.

### Quote AI analysis first

Recommend uploads of **15 minutes or less** for a single edit, not as a hard limit. Fresh analysis of the full source uses one monthly video edit per started 15 minutes, including `force`. A 42-minute source costs three edits even if the requested cut is short.

For `analyze_video` or `repurpose_video`, first request the quote without confirmation fields. On `needs_analysis_confirmation`, show the returned `message` verbatim (duration, cost, remaining allowance and reuse), ask whether to proceed, and stop. Only after an explicit yes repeat with `confirm_analysis: true` and the exact `analysis_quote_id`. A changed quote needs new approval. If the balance is insufficient, suggest a shorter upload. Poll without confirmation fields or `force`. Cached reads, retries of failed analyses without `force`, and additional clips from that analysis spend no more edits.

### Repurpose into shorts

1. Check `get_usage` and agree on the upload, number of clips, duration and caption style. `repurpose_video` shares cached analysis with `analyze_video`. Follow the quote workflow above. That consent does not authorize renders. Never force a fresh analysis merely to get a preview.
2. Preview with `video_id`, `count` (1–5), `duration_seconds` (15–90) and `confirmed: false`. While `processing`, respect `retry_after_seconds`. At `needs_confirmation` show every 9:16 cut, timestamps, rationale, and whether captions are transcript lines or just a highlight label. When available explain `hook_strength`, `relevance` to the footage and combined `score` as editorial signals, not probabilities of going viral. Older cached results can be unscored; never force a new analysis for scores. For custom framing, music or caption changes use the editor workflow instead.
3. Wait for approval of the exact set and storage cost, then resend unchanged options with its `preview_id` and `confirmed: true`. For each `rendered_video_id` check `get_generation_status` with `generation_id`. Report the finished links and any failures separately. Never schedule or publish from render consent.

### Edit a single timeline

Editing works on a draft of uploaded footage, not a published post. Check `get_usage` (`capabilities.mcp_video_editing`); on Free offer the browser editor. Resolve `video_id` from `/projects/{projectId}/videos/{videoId}/edit` or `list_studio_videos`.

1. Call `start_video_edit` without `agreed` and send `reply_to_user_now` verbatim, including the live editor link. Pass `proposed_team` sized to the request: all seven (video_analyst, story_director, video_editor, caption_designer, visual_designer, audio_engineer, quality_controller) for a full Reel, only relevant roles for a targeted edit. Ask whether they want them.
2. For judgment calls like finding highlights, use `analyze_video` with the quote workflow above. Poll `processing` until `ready` without `force`. Highlights are candidates, not a required clip list. `suggest_silence_cuts` is free. Analyzing a new render needs its own quote.
3. Read `get_video_timeline` for clips, captions, transitions, soundtrack, limits and both clocks. Ask and wait for purpose, target length, soundtrack, captions, cuts, transitions and whether to start now. Call `start_video_edit` again with `agreed: true` and their `brief`, `team` only if accepted, `target_seconds` if specified, and `start` as chosen (`now` or `when_opened`).
4. For a new cut use `set_clips` on original footage; for adjustments use `trim_clip`, `split_clip`, `reorder_clips`, `delete_clip`. Split before cutting a middle section or transitioning inside a take. Use `set_transition` and `set_video_frame` as agreed (9:16 for vertical shorts). Choose clip count from the brief and highlights. Explain key decisions.
5. Use `upload_music` before `set_music`. For attachments send `file_base64` and `file_name`, chunking with `chunk_index`/`chunk_count` up to 24 if needed. If bytes are unavailable, offer a public `url`, manual audio-lane drop or original sound. Narration is added in the browser editor. Use `set_captions` last on the finished clock (3-7 words per line, hook from the first frame).
6. If production is paused at any stage, stop and wait. Render last with `render_video_edit` and the agreed title once the timeline is right. On `needs_confirmation` ask the returned questions, apply the answers, then use `confirmed: true`. Poll `get_generation_status` passing `rendered_video_id` as `generation_id` and report `watch_url`, not the editor link. A follow-up edit needs a new `start_video_edit` brief on the cut. Rendering is not publishing.
