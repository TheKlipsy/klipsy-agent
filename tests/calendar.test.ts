import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCalendar } from '../skills/klipsy/scripts/parse-calendar.ts';
import { planBatch } from '../skills/klipsy/scripts/plan-batch.ts';

const header = 'Date,Channel,Caption,Status';

test('reads the BOM-prefixed planner export without losing quoted lines or promoting drafts', () => {
  const batch = parseCalendar([
    `\uFEFF${header}`,
    '"2028-02-29","Threads","First, ""hello""\nsecond line","Ready"',
    '"2028-03-01","","","Idea"',
    '2028-03-02,Threads,Work in progress,Draft',
    '2028-03-03,Threads,Done,Published',
    '',
  ].join('\r\n'));
  assert.deepEqual(batch.map(row => row.action), ['preview', 'skip', 'skip', 'skip']);
  assert.equal(batch[0]?.caption, 'First, "hello"\nsecond line');
  assert.equal(batch[0]?.time, null);
});

test('flags both conflicting rows before previewing, not another account or a slot five minutes away', () => {
  const batch = parseCalendar(`${header},Time
2028-02-29,Threads,First,Ready,10:00
2028-02-29,threads,Second,Ready,10:04
2028-02-29,Threads,Third,Ready,10:09
2028-02-29,X,Fourth,Ready,10:00`);
  assert.deepEqual(batch.map(row => row.action), ['review', 'review', 'preview', 'preview']);
});

test('holds invalid dates, missing fields, uncertain statuses and escaped cells for review', () => {
  const rows = parseCalendar(`${header}
2027-02-29,X,Hi,Ready
2027-02-28,,Hi,Ready
2027-02-28,X,Hi,Approved
2027-02-28,X,"'  @someone",Ready
2027-02-28,X,Hi,Ready,unexpected`);
  assert(rows.every(row => row.action === 'review' && row.issues.length));
  assert.equal(rows[3]?.caption, "'  @someone");
  assert.throws(() => parseCalendar(`${header}\n2027-02-28,X,"unfinished,Ready`), /quoting/);
  assert.throws(() => parseCalendar(`${header},Date`), /duplicate/);
});

const threads = { platform: 'threads', content_kinds: ['text'], text_max_length: { text: 500 }, options: [] };
const accounts = [{ ...threads, account_id: 't', usable: true }];
const calendar = { accounts, calendar_id: 'c', timezone: 'Europe/Paris', today: '2026-12-14', publishes: true,
  planned_posts: [{ id: 'existing', date: '2026-12-15', time: '10:01', state: 'planned' }] };
const rules = { platforms: [threads], accounts };
const usage = { quotas: [{ key: 'mcp_actions_per_month', remaining: 4 }] };
const rows = parseCalendar(`${header}\n2026-12-15,Threads,Hi,Ready\n2026-12-16,Threads,Bye,Ready`)
  .map(row => ({ ...row, account_ids: ['t'], time: '10:00', confirm: true, activate_calendar: true }));

test('prepares preview-only arguments, keeps explicit local times and warns about existing bookings', () => {
  const plan = planBatch({ calendar, rules, usage, rows });
  assert.deepEqual(plan.issues, []);
  assert.equal(plan.actions, 4);
  assert.deepEqual(plan.previews[0]?.nearby_post_ids, ['existing']);
  assert.equal(plan.previews.length, 2);
  for (const { args } of plan.previews) {
    assert.equal(args.confirm, false);
    assert.equal(args.time, '10:00');
    assert(!('activate_calendar' in args));
    assert.deepEqual(args.account_ids, ['t']);
  }
});

test('withholds the whole batch on budget shortage, overlapping mapped accounts or invalid content', () => {
  const limited = { quotas: [{ key: 'mcp_actions_per_month', remaining: 3 }] };
  for (const change of [
    { usage: limited },
    { rows: rows.map(row => ({ ...row, date: '2026-12-15' })) },
    { rows: rows.map(row => ({ ...row, caption: 'a'.repeat(501) })) },
  ]) {
    const plan = planBatch({ calendar, rules, usage, rows, ...change });
    assert(plan.issues.length);
    assert.deepEqual(plan.previews, []);
  }
  assert.throws(() => planBatch({ calendar, rules, usage, rows: [{ ...rows[0], status: 'published' }] }), /skipped/);
});

test('accepts an omitted paid quota but not missing Free usage, and catches clashes across midnight', () => {
  const paid = { plan: { key: 'personal' }, quotas: [] };
  assert.equal(planBatch({ calendar, rules, usage: paid, rows }).previews.length, 2);
  assert.throws(() => planBatch({ calendar, rules, usage: { plan: { key: 'free' }, quotas: [] }, rows }), /allowance/);
  const close = rows.map((row, i) => ({ ...row, time: i ? '00:01' : '23:59' }));
  assert.equal(planBatch({ calendar, rules, usage: paid, rows: close }).previews.length, 0);
  const csv = `${header},Time\n2026-12-15,Threads,A,Ready,23:59\n2026-12-16,Threads,B,Ready,00:01`;
  assert(parseCalendar(csv).every(row => row.action === 'review'));
});

test('uses live reply capabilities, counts each attempt and keeps unrelated account bookings separate', () => {
  const step = { type: 'first_comment', account_id: 't', text: 'First reply', delay_minutes: 0 };
  const replyRules = { ...rules, follow_ups: {
    platforms: { threads: ['thread', 'first_comment'] }, max_steps: 10, max_delay_minutes: 1440,
  } };
  const target = { ...calendar, planned_posts: [{ ...calendar.planned_posts[0], account_ids: ['other'] }] };
  const plan = (follow_ups: object[]) => planBatch({
    calendar: target, usage, rules: replyRules, rows: [{ ...rows[0], follow_ups }],
  });
  const thread = { ...step, type: 'thread', delay_minutes: 15 };
  const result = plan([step, thread]);
  assert.equal(result.actions, 4);
  assert.deepEqual(result.previews[0]?.nearby_post_ids, []);
  assert.deepEqual(result.previews[0]?.args.follow_ups, [step, thread]);
  assert.match(plan([thread, step]).issues.join(), /must come first/);
  assert.match(plan([step, thread, thread]).issues.join(), /Need 5 actions/);
  assert.match(plan([{ ...step, type: 'unsupported', delay_minutes: -1 }]).issues.join(), /unsupported.*invalid delay/);
  assert.throws(() => plan([{ ...step, account_id: 'other' }]), /selected account/);
});
