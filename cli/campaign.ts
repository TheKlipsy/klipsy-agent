import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { gapMinutes, record, records, strings, text } from '../skills/klipsy/scripts/input.ts';
import { planBatch } from '../skills/klipsy/scripts/plan-batch.ts';
import type { Client, Fields } from './mcp.ts';

type Step = 'dry-run' | 'preview' | 'approve' | 'resume';
type Receipt = {
  row: number;
  status: 'pending' | 'previewed' | 'uncertain' | 'scheduled' | 'refused';
  request?: string;
  preview?: string;
  followUpHash?: string;
  utc?: number;
  id?: string;
};
type State = { campaign: string; rows: Receipt[] };

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// The calendar groups replies by destination, preserving order within each chain.
function replyChains(steps: unknown) {
  return records(steps, 'follow_ups').map(({ account_id, type, text: body, delay_minutes }) => ({
    account_id: text(account_id, 'account_id'), type, text: body, delay_minutes,
  })).sort((a, b) => a.account_id.localeCompare(b.account_id));
}

function parseCampaign(input: unknown) {
  const source = record(input, 'campaign');
  const project_id = text(source.project_id, 'project_id');
  const calendar_id = text(source.calendar_id, 'calendar_id');
  assert(project_id.trim() && calendar_id.trim(), 'Select a project and calendar');
  assert(source.rows === undefined || source.posts === undefined, 'Supply rows or posts, not both');
  const selected = records(source.rows ?? source.posts, 'rows');
  const allowed = new Set([
    'row', 'channel', 'status', 'action', 'issues', 'date', 'time', 'account_ids', 'text', 'caption',
    'account_settings', 'media_id', 'studio_video_id', 'ai_generated', 'follow_ups', 'args',
  ]);
  const rows = selected.map((entry, index) => {
    for (const key of Object.keys(entry)) assert(allowed.has(key), `Unknown campaign row field: ${key}`);
    assert(entry.text === undefined || entry.caption === undefined, 'Provide caption or text, not both');
    const row = entry.row ?? index + 1;
    assert(typeof row === 'number' && Number.isSafeInteger(row) && row > 0, 'Invalid campaign row number');
    const account_ids = strings(entry.account_ids, 'account_ids');
    const args = record(entry.args ?? {}, 'row.args');
    for (const key of Object.keys(args)) {
      assert(!allowed.has(key) && !['calendar_id', 'post_id', 'activate_calendar', 'confirm', 'confirmed', 'follow_up_token'].includes(key),
        `Reserved campaign argument: ${key}`);
    }
    return {
      status: 'ready', action: 'preview', issues: [], ...entry, row, account_ids, args,
      date: text(entry.date, 'date'), time: text(entry.time, `row ${row} local time`),
      caption: entry.caption ?? entry.text ?? '', follow_ups: entry.follow_ups,
    };
  });
  assert(rows.length && new Set(rows.map(row => row.row)).size === rows.length, 'Select distinct campaign rows');
  return { project_id, calendar_id, rows };
}

function load(path: string, initial: State): State {
  const state = record(JSON.parse(readFileSync(path, 'utf8')), 'state');
  assert(state.campaign === initial.campaign, 'Campaign has changed. Do not reuse this state or approval');
  const rows = records(state.rows, 'state rows');
  assert(rows.length === initial.rows.length && rows.every((row, i) => row.row === initial.rows[i]?.row
    && ['pending', 'previewed', 'scheduled', 'refused', 'uncertain'].includes(String(row.status))
    && (row.status !== 'previewed' || (typeof row.preview === 'string' && Number.isFinite(row.utc)))
    && (row.status !== 'scheduled' || typeof row.id === 'string')), 'Invalid campaign state');
  return { campaign: initial.campaign, rows: rows as Receipt[] };
}

// Only opaque hashes, row numbers, status, UTC milliseconds and saved IDs go to disk.
// Replace the journal atomically before each confirm, not just on successful return.
function checkpoint(path: string, state: State) {
  const next = `${path}.next`;
  writeFileSync(next, JSON.stringify(state), { flag: 'wx', mode: 0o600, flush: true });
  renameSync(next, path);
}

function utcTime(result: Fields) {
  const stamp = text(record(result.scheduled_for, 'scheduled_for').utc, 'scheduled_for.utc');
  const utc = Date.parse(/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(:\d\d)?$/.test(stamp) ? `${stamp}Z` : stamp);
  assert(Number.isFinite(utc), 'Invalid UTC preview date');
  return utc;
}

type Options = { path?: string; approval?: string; proof?: Fields; link?: string };

export async function campaign(client: Client, step: Step, input: unknown, { path, approval, proof, link }: Options) {
  const { project_id, calendar_id, rows } = parseCampaign(input);
  const initial: State = { campaign: digest(input), rows: rows.map(({ row }) => ({ row, status: 'pending' })) };
  const lock = path && `${path}.lock`;
  if (lock) {
    try {
      closeSync(openSync(lock, 'wx', 0o600));
    } catch {
      assert.fail('Cannot lock campaign state. Check the path and whether another process is running');
    }
  }
  try {
    const state = path && existsSync(path) ? load(path, initial) : initial;
    const save = () => {
      assert(path, 'Provide --state for this campaign');
      checkpoint(path, state);
    };
    const summary = () => state.rows.map(({ row, status, id }) => ({ row, status, id }));
    const receipts = new Map(state.rows.map(receipt => [receipt.row, receipt]));
    const selected = rows.filter(item => receipts.get(item.row)?.status !== 'scheduled');
    const results: Fields[] = [];
    if (!selected.length) return { status: 'scheduled', rows: summary() };
    if (step === 'approve' || step === 'resume') assert(state !== initial, 'No saved campaign state');
    async function calendar(followUpsFor?: string, dates?: string[]): Promise<Fields> {
      const data = await client.call('list_calendars', {
        project_id, ...(followUpsFor && { follow_ups_for: followUpsFor }),
        ...(dates && client.schema('list_calendars').keys.includes('capacity_dates') && { capacity_dates: dates }),
      });
      const target = records(data.calendars, 'calendars').find(item => item.calendar_id === calendar_id);
      assert(target, 'Calendar not found in selected project');
      return { ...target, daily_caps: data.daily_caps, daily_usage: data.daily_usage };
    }
    async function reconcile() {
      const target = await calendar().catch(() => null);
      return {
        status: 'uncertain', rows: summary(), results, planned_posts: target?.planned_posts ?? null,
        message: 'Confirmation may have succeeded. Inspect the calendar with the owner; do not resend.',
      };
    }
    const uncertain = state.rows.find(item => item.status === 'uncertain');
    if (link) {
      // An owner can attest to an exact saved ID. Matching the time alone is never sufficient.
      const [number, id, ...extra] = link.split('=');
      assert(step === 'resume' && uncertain && number === String(uncertain.row) && id && !extra.length
        && !state.rows.some(row => row.id === id), 'Use --link ROW=POST_ID for a verified uncertain row');
      const source = selected.find(row => row.row === uncertain.row)!;
      const planned = records((await calendar(source.follow_ups ? id : undefined)).planned_posts, 'planned_posts');
      const match = planned.find(post => post.id === id && post.state === 'planned' && post.date === source.date
        && typeof post.time === 'string' && post.time.slice(0, 5) === source.time);
      assert(match, 'No matching planned ID at this calendar date and time. Do not resend');
      if (match.account_ids !== undefined) {
        const ids = strings(match.account_ids, 'planned account IDs');
        assert(ids.length === source.account_ids.length && source.account_ids.every(id => ids.includes(id)),
          'Planned destinations differ from the approved accounts. Do not resend');
      }
      if (source.follow_ups) {
        assert.deepEqual(replyChains(match.follow_ups ?? []), replyChains(source.follow_ups),
          'Planned follow-ups differ from the approved sequence. Do not resend');
      } else {
        assert(!match.follow_up_count, 'Unexpected follow-ups on this planned post. Do not resend');
      }
      uncertain.id = id;
      uncertain.status = 'scheduled';
      save();
      return { status: selected.length === 1 ? 'scheduled' : 'needs_preview', rows: summary() };
    }
    if (uncertain) return await reconcile();
    if (step === 'resume') return { status: 'needs_preview', rows: summary() };
    if (step === 'approve') {
      assert(selected.every(item => receipts.get(item.row)?.status === 'previewed') && approval === digest(state),
        'Approval must match the exact successful previews. Run campaign preview first');
    }
    const target = await calendar(undefined, [...new Set(selected.map(row => row.date))]);
    const rules = await client.call('get_posting_rules', { project_id });
    const usage = await client.call('get_usage');
    const plan = planBatch({ calendar: target, usage, rules, rows: selected }, step === 'approve' ? 1 : 2);
    const reviewed = proof ? records(proof.results, 'preview results') : [];
    const tokens = new Map<number, string>();
    const previews = plan.previews.map((preview, index) => {
      const item = selected[index]!;
      const args: Fields = JSON.parse(JSON.stringify({ ...preview.args, ...item.args }));
      if (args.follow_ups) {
        assert(client.schema('schedule_post').keys.includes('follow_up_token'), 'Follow-up confirmation not supported');
      }
      const request = digest([args, plan.timezone, preview.checks]);
      if (step === 'approve') {
        const receipt = receipts.get(item.row);
        assert(receipt?.request === request, 'The calendar or posting rules changed. Preview again');
        if (args.follow_ups) {
          const match = reviewed.find(result => result.row === item.row);
          assert(match, 'Follow-ups require --approval - with the reviewed preview JSON on stdin');
          const token = text(record(match.result, 'preview').follow_up_token, 'follow_up_token');
          assert(digest(match) === receipt.followUpHash, 'Follow-up proof does not match this preview');
          tokens.set(item.row, token);
        }
      }
      client.validate('schedule_post', args);
      const unknown = preview.nearby_post_ids.filter(id => !state.rows.some(row => row.status === 'scheduled' && row.id === id));
      if (unknown.length) plan.issues.push(`Row ${item.row}: check nearby bookings before scheduling`);
      return { ...preview, args, request };
    });
    if (plan.issues.length || step === 'dry-run') {
      return { status: plan.issues.length ? 'blocked' : 'dry_run', ...plan, previews, rows: summary() };
    }
    if (step === 'preview') {
      for (const receipt of state.rows) {
        if (receipt.status !== 'scheduled') {
          receipt.status = 'pending';
          delete receipt.preview;
          delete receipt.request;
          delete receipt.followUpHash;
          delete receipt.utc;
        }
      }
      save();
    }
    for (const { row, args, request } of previews) {
      const receipt = receipts.get(row)!;
      if (step === 'preview') {
        const result = await client.call('schedule_post', args, true).catch(() => null);
        if (!result) return { status: 'blocked', rows: summary(), results, issues: [`Row ${row}: preview did not complete`] };
        results.push({ row, args, result });
        if (result.status !== 'preview') {
          receipt.status = 'refused';
          save();
          return { status: 'refused', rows: summary(), results };
        }
        const utc = utcTime(result);
        if (args.follow_ups) {
          const token = text(result.follow_up_token, 'follow_up_token');
          assert(token.trim(), 'Missing follow-up confirmation token');
          receipt.followUpHash = digest({ row, args, result });
        }
        const accounts = strings(args.account_ids, 'account_ids');
        for (const other of rows) {
          const previous = receipts.get(other.row)!;
          if (previous.utc !== undefined && Math.abs(previous.utc - utc) < gapMinutes * 60_000
            && other.account_ids.some(id => accounts.includes(id))) {
            return { status: 'blocked', rows: summary(), results, issues: [`UTC conflict: rows ${other.row} and ${row}`] };
          }
        }
        receipt.status = 'previewed';
        receipt.utc = utc;
        receipt.request = request;
        receipt.preview = digest([result, randomUUID()]);
        save();
      } else {
        receipt.status = 'uncertain';
        save();
        try {
          const confirm: Fields = { ...args, confirm: true };
          if (tokens.has(row)) confirm.follow_up_token = tokens.get(row);
          const result = await client.call('schedule_post', confirm, true);
          results.push({ row, result });
          if (result.status === 'scheduled' && typeof result.id === 'string' && result.id) {
            receipt.status = 'scheduled';
            receipt.id = result.id;
          } else if (result.status === 'too_close' || result.status === 'limit_reached') {
            receipt.status = 'refused';
          }
        } catch {
          return await reconcile();
        }
        if (receipt.status === 'uncertain') return await reconcile();
        save();
        if (receipt.status === 'refused') return { status: 'refused', rows: summary(), results };
      }
    }
    return step === 'preview'
      ? { status: 'needs_approval', rows: summary(), results, approval: digest(state),
        approval_input: state.rows.some(row => row.status === 'previewed' && row.followUpHash) ? 'stdin' : 'hash' }
      : { status: 'scheduled', rows: summary(), results };
  } finally {
    if (lock) unlinkSync(lock);
  }
}
