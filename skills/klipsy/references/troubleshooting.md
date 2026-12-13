## Troubleshooting

- On timeout, error, `processing`, `duplicate` or `unconfirmed`, stop sending. With a `post_target_id`, read `get_post_target_detail` and report its state, URL and warnings. Without one, use recent `list_posts` for that project/platform and compare content, account and timing. Inspect plausible targets by ID. No match or multiple matches is not proof of failure: ask the owner to verify on the platform. Never invent an ID or replay the send.
- For a missing schedule confirmation, inspect `list_calendars` and the calendar itself with the user. An upcoming slot alone may not identify a post. Do not create a second row or overwrite a possible match.
- For known failures, inspect `list_posts` (`failed` or `partially_failed`), target detail and, if relevant, `list_automation_runs`. Only offer `retry_post_target` for a definitively failed, eligible target after the cause is resolved and explicit approval. Never retry successful siblings, uncertain publishes, released media or blocked content.
- For pauses and plan limits check project, account and calendar state and `get_usage`. Give the exact reason, reset time or reconnection path. Do not change plan settings, resume publishing or bypass a refusal on the user's behalf.

### Recover a campaign

Build one row per target: account, scheduled time, target ID, actual status, platform link, follow-up progress and next safe step. Leave published siblings alone. Wait on processing, scheduled retries and pending approvals. A removed post is not a failed send.

For an uncertain Instagram, Threads, Bluesky or Facebook Page (text/photo) target, `reconcile_post_target` with `post_target_id` and `confirm: false` checks recent provider posts. Unsent calendar follow-ups block linking because it could release them. On `needs_confirmation` present the single match (account, caption, type, timestamp and link). The provider check compares metadata, not media bytes. Ask the owner to verify it. Only then repeat with that `remote_id` and `confirm: true`. This rechecks and links a receipt, not a new post. Verify with `get_post_target_detail`. On ambiguity, no match, unsupported provider, changed evidence or timeout, report unresolved and stop. Never substitute an arbitrary ID or resend.
