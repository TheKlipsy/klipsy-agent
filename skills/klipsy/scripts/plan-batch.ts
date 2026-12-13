import assert from 'node:assert/strict';
import { gapMinutes, isDate, record, records, slotMinute, strings, text } from './input.ts';
import { validatePost } from './validate-post.ts';

export function remainingActions(usage: unknown, tool?: string) {
  const snapshot = record(usage, 'usage');
  const quota = records(snapshot.quotas, 'quotas').find(item => item.key === 'mcp_actions_per_month');
  // get_usage omits the MCP quota entirely for uncapped paid plans.
  if (!quota) {
    const plan = text(record(snapshot.plan, 'usage.plan').key, 'plan.key');
    assert(['personal', 'creator', 'studio', 'agency'].includes(plan), 'Check get_usage for the current MCP allowance');
  }
  if (tool && quota?.spent_by !== undefined && !strings(quota.spent_by, 'spent_by').includes(tool)) return null;
  const remaining = quota ? quota.remaining : null;
  assert(remaining === null || (typeof remaining === 'number' && Number.isSafeInteger(remaining) && remaining >= 0),
    'Unknown remaining allowance');
  return remaining;
}

export function planBatch(input: unknown, actionsPerRow: 1 | 2 = 2) {
  const { calendar, usage, rules, rows } = record(input, 'input');
  const target = record(calendar, 'calendar');
  const calendar_id = text(target.calendar_id, 'calendar_id');
  const timezone = text(target.timezone, 'timezone');
  const today = text(target.today, 'today');
  assert(calendar_id && timezone && isDate(today), 'Select a calendar with its local date and timezone');
  assert(target.publishes === true, 'Calendar is not publishing; resolve with the owner first');
  const accounts = records(target.accounts, 'calendar.accounts');
  const caps = record(target.daily_caps ?? {}, 'daily_caps');
  const usageByDay = record(target.daily_usage ?? {}, 'daily_usage');
  const proposed = new Map<string, number>();
  const planned = records(target.planned_posts, 'planned_posts')
    .filter(item => item.state === 'planned')
    .map(item => ({
      id: item.id, minute: slotMinute(text(item.date, 'date'), text(item.time, 'time').slice(0, 5)),
      accounts: item.account_ids === undefined ? null : strings(item.account_ids, 'planned account_ids'),
    }));
  const remaining = remainingActions(usage);
  const selected = records(rows, 'rows');
  assert(selected.length && new Set(selected.map(row => row.row)).size === selected.length, 'Select distinct rows');
  const actions = selected.reduce((total, row) => total + actionsPerRow + records(row.follow_ups ?? [], 'follow_ups').length, 0);
  const issues: string[] = [];
  if (remaining !== null && actions > remaining) issues.push(`Need ${actions} actions; ${remaining} remaining`);
  const slots = new Map<string, number>();
  const previews = selected.map(row => {
    const number = row.row;
    assert(typeof number === 'number' && Number.isSafeInteger(number) && number > 0, 'Missing source row number');
    assert(row.status === 'ready' && row.action === 'preview' && Array.isArray(row.issues) && !row.issues.length,
      `Row ${number}: resolve held or skipped rows before including them`);
    const date = text(row.date, 'date');
    const time = text(row.time, `row ${number} local time`);
    const account_ids = strings(row.account_ids, 'account_ids');
    assert(date >= today, `Row ${number}: calendar date is in the past`);
    const minute = slotMinute(date, time);
    const booked = record(usageByDay[date] ?? {}, 'daily_usage by account');
    for (const id of account_ids) {
      assert(accounts.some(account => account.account_id === id && account.usable === true),
        `Row ${number}: unavailable account on this calendar`);
      const cap = caps[id];
      if (cap !== undefined) {
        const used = booked[id] ?? 0;
        assert(typeof cap === 'number' && Number.isSafeInteger(cap) && cap >= 0
          && typeof used === 'number' && Number.isSafeInteger(used) && used >= 0, 'Invalid daily capacity');
        const key = `${date}:${id}`;
        const total = (proposed.get(key) ?? used) + 1;
        proposed.set(key, total);
        if (total > cap) issues.push(`Row ${number}: daily limit of ${cap} posts for ${id} on ${date}`);
      }
      for (let offset = 1 - gapMinutes; offset < gapMinutes; offset++) {
        const peer = slots.get(`${id}:${minute + offset}`);
        if (peer) issues.push(`Rows ${peer} and ${number} are less than five minutes apart for ${id}`);
      }
      slots.set(`${id}:${minute}`, number);
    }
    const nearby = planned.filter(item => Math.abs(item.minute - minute) < gapMinutes
      && (!item.accounts || item.accounts.some(id => account_ids.includes(id))));
    const args = {
      calendar_id, date, time, account_ids, text: text(row.caption, 'caption'),
      account_settings: row.account_settings, media_id: row.media_id, studio_video_id: row.studio_video_id,
      follow_ups: row.follow_ups,
      ai_generated: row.ai_generated, confirm: false,
    };
    const checks = validatePost({ rules, post: args });
    for (const check of checks) {
      for (const problem of check.issues) issues.push(`Row ${number} (${check.account_id}): ${problem}`);
    }
    return { row: number, args, checks, nearby_post_ids: nearby.map(post => post.id) };
  });
  return { timezone, actions, remaining, issues, previews: issues.length ? [] : previews };
}
