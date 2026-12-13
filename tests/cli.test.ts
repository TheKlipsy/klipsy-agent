import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { campaign as runCampaign } from '../cli/campaign.ts';
import { exitCode, run } from '../cli/commands.ts';
import { connect } from '../cli/mcp.ts';
import { record, records, text } from '../skills/klipsy/scripts/input.ts';
import contract from './mcp-contract.json' with { type: 'json' };

type Fields = Record<string, unknown>;
const token = 'test-bearer.get-from-env-only';
const platform = { platform: 'threads', content_kinds: ['text'], text_max_length: { text: 500 }, options: [] };
const accounts = [{ ...platform, account_id: 't', usable: true }];
const calendar = {
  calendar_id: 'c', accounts, timezone: 'Europe/Paris', today: '2028-01-01', publishes: true, planned_posts: [],
};
const usage = (remaining = 4) => ({
  quotas: [{ key: 'mcp_actions_per_month', remaining }], capabilities: { mcp_video_editing: true },
});
const campaign = {
  project_id: 'p', calendar_id: 'c', rows: ['First', 'Second'].map((caption, i) => ({
    account_ids: ['t'], caption, date: `2028-01-0${i + 2}`, time: '10:00',
  })),
};

function files(t: TestContext, input: unknown = campaign) {
  const file = `tests/.cli-${randomUUID()}.json`;
  const state = `${file}.klipsy-state.json`;
  writeFileSync(file, typeof input === 'string' ? input : JSON.stringify(input));
  t.after(() => {
    for (const path of [file, state, `${state}.lock`, `${state}.next`]) rmSync(path, { force: true });
  });
  return { file, state, args: ['--file', file, '--state', state] };
}

function server(override: (name: string, args: Fields) => Fields | undefined = () => undefined) {
  const calls: { name: string; args: Fields }[] = [];
  const registry = {
    ...contract,
    future_read: { readOnly: true, required: ['nested'], optional: [] },
    future_write: { readOnly: false, required: ['nested'], optional: [] },
  };
  const tools = Object.entries(registry).map(([name, tool]) => ({
    name, annotations: { readOnlyHint: tool.readOnly },
    inputSchema: { required: tool.required, properties: Object.fromEntries([...tool.required, ...tool.optional].map(key => [key, {}])) },
  }));
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(url, 'https://theklipsy.com/mcp/klipsy');
    assert.equal(init?.redirect, 'error');
    assert(init?.signal);
    const headers = new Headers(init.headers);
    assert.equal(headers.get('Authorization'), `Bearer ${token}`);
    const { method, params, id } = JSON.parse(String(init.body));
    const rpc = (result: Fields) => Response.json({ jsonrpc: '2.0', id, result }, { headers: { 'Mcp-Session-Id': 'session' } });
    if (method === 'initialize') return rpc({ protocolVersion: params.protocolVersion });
    assert.equal(headers.get('Mcp-Session-Id'), 'session');
    assert.equal(headers.get('MCP-Protocol-Version'), '2025-06-18');
    if (method === 'notifications/initialized') {
      assert.equal(id, undefined);
      return new Response(null, { status: 202 });
    }
    if (method === 'tools/list') return params.cursor
      ? rpc({ tools: tools.slice(1) }) : rpc({ tools: tools.slice(0, 1), nextCursor: 'page-two' });
    assert.equal(method, 'tools/call');
    const { name, arguments: args } = params;
    calls.push({ name, args });
    const result = override(name, args);
    if (result?.isError) return rpc(result);
    if (result) return rpc({ structuredContent: result });
    if (name === 'get_usage') return rpc({ structuredContent: usage() });
    if (name === 'list_calendars') return rpc({ structuredContent: { calendars: [calendar] } });
    if (name === 'get_posting_rules') return rpc({ structuredContent: { accounts, platforms: [platform] } });
    if (name === 'schedule_post') return rpc({ structuredContent: args.confirm
      ? { status: 'scheduled', id: `saved-${args.date}`, post_url: 'https://example.test/post' }
      : { status: 'preview', scheduled_for: { utc: `${args.date}T09:00:00Z` } } });
    const data = JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify({ name, args }) }] } });
    return new Response(`event: message\ndata: {"method":"notifications/progress"}\n\ndata: ${data}\n\n`,
      { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
  };
  const cli = async (...argv: string[]) => record(await run(argv, { KLIPSY_MCP_KEY: token }, fetcher), 'result');
  return { calls, cli, fetcher, schedules: () => calls.filter(call => call.name === 'schedule_post').map(call => call.args) };
}

test('direct publication failures and unresolved receipts exit nonzero without replay', async () => {
  for (const [receipt, expected] of [
    [{ status: 'unconfirmed' }, 1], [{ status: 'duplicate' }, 1],
    [{ success: false }, 1], [{ status: 'published', success: true }, 0],
  ] as const) {
    const { cli, calls } = server(name => name === 'post_to_threads' ? receipt : undefined);
    const result = await cli('call', 'post_to_threads', '--args', '{"account_id":"t","text":"First"}', '--confirm');
    assert.equal(exitCode(result), expected);
    assert.equal(calls.filter(call => call.name === 'post_to_threads').length, 1);
  }
});

test('daily caps combine all proposed rows and live bookings before spending a preview action', async t => {
  const { args } = files(t, { ...campaign, rows: [
    campaign.rows[0], { ...campaign.rows[1], date: '2028-01-02', time: '15:00' },
  ] });
  for (const used of [0, 1]) {
    const { cli, schedules, calls } = server(name => name === 'list_calendars' ? {
      calendars: [calendar], daily_caps: { t: used + 1 }, daily_usage: { '2028-01-02': { t: used } },
    } : undefined);
    const result = await cli('campaign', 'preview', ...args);
    assert.deepEqual(calls[0]?.args.capacity_dates, ['2028-01-02']);
    assert.equal(result.status, 'blocked');
    assert.match(String(result.issues), /Row 2: daily limit/);
    assert.deepEqual(schedules(), []);
  }
});

test('growth brief scopes the calendar before live audience reads and reuses the stored evidence', async () => {
  const { cli, calls } = server();
  const args = ['growth', 'brief', '--project-id', 'p', '--calendar-id', 'c'];
  assert.equal((await cli(...args)).audience, null);
  assert.deepEqual(calls.map(call => call.name), ['list_calendars', 'get_usage', 'get_posting_rules', 'get_project_context', 'get_growth_plan', 'get_campaign_results']);
  await assert.rejects(cli(...args.slice(0, -1), 'another', '--targets', 'x'), /calendar in this project/);
  assert(!calls.some(call => call.name === 'get_audience_insights'));
  await cli(...args, '--targets', 'first,second');
  assert.deepEqual(calls.at(-1), { name: 'get_audience_insights', args: { project_id: 'p', post_target_ids: ['first', 'second'] } });
});

test('growth simulation never schedules and a file cannot opt itself into saving', async t => {
  const { cli, calls } = server();
  const input = { calendar_id: 'c', name: 'First week', posts: [{ account_id: 't', text: 'Our launch' }] };
  const { file } = files(t, input);
  await cli('growth', 'simulate', '--file', file);
  await cli('growth', 'save', '--file', file);
  assert.deepEqual(calls, [false, true].map(save_draft => ({ name: 'prepare_campaign', args: { ...input, save_draft } })));
  writeFileSync(file, JSON.stringify({ ...input, save_draft: true }));
  await assert.rejects(cli('growth', 'simulate', '--file', file), /growth save/);
  await assert.rejects(cli('call', 'prepare_campaign', '--file', file, '--confirm'), /reviewed/);
  assert.equal(calls.length, 2);
});

test('a refused video analysis explains the shortfall without retrying or echoing the bearer', async () => {
  const { cli, calls } = server(name => name === 'repurpose_video'
    ? { isError: true, content: [{ type: 'text', text: `Analysis requires 3 video edits. Nothing was spent. ${token}` }] }
    : undefined);
  await assert.rejects(cli('repurpose', '--video-id', 'v'), /requires 3 video edits\. Nothing was spent\. \[REDACTED\]$/);
  assert.deepEqual(calls.map(call => call.name), ['get_usage', 'repurpose_video']);
});

test('destination conversion needs explicit approval and the exact preview ID', async () => {
  const { cli, calls } = server();
  const args = ['convert', '--video-id', 'v', '--platform', 'instagram'];
  await cli(...args);
  await assert.rejects(cli(...args, '--confirm'), /preview-id/);
  await assert.rejects(cli('call', 'convert_video', '--confirm'), /reviewed/);
  await cli(...args, '--confirm', '--preview-id', 'preview');
  assert.deepEqual(calls.filter(row => row.name === 'convert_video').map(row => row.args), [
    { video_id: 'v', platform: 'instagram', confirmed: false },
    { video_id: 'v', platform: 'instagram', confirmed: true, preview_id: 'preview' },
  ]);
});

test('discovers paginated live schemas, initializes a session, reads SSE text and limits arbitrary writes', async () => {
  const { cli, calls } = server();
  await assert.rejects(run(['projects'], { HOME: resolve('tests', randomUUID()) },
    async () => assert.fail('No auth means no HTTP')), /klipsy login/);
  await cli('projects');
  await cli('accounts', '--project-id', 'p');
  const args = ['--args', '{"nested":{"key":true}}'];
  await cli('call', 'future_read', ...args);
  await assert.rejects(cli('call', 'future_write', ...args), /--confirm/);
  await assert.rejects(cli('call', 'future_read', '--args', '{"wrong":1}'), /Unknown argument/);
  await assert.rejects(cli('call', 'schedule_post', '--confirm', ...args), /reviewed/);
  assert.deepEqual(calls, [
    { name: 'list_projects', args: {} }, { name: 'list_connected_accounts', args: { project_id: 'p' } },
    { name: 'future_read', args: { nested: { key: true } } },
  ]);
  await cli('call', 'future_write', ...args, '--confirm');
  assert.deepEqual(calls.slice(-2).map(call => call.name), ['get_usage', 'future_write']);
});

test('weekly analytics requests one dated series; CSV import is offline and separates non-Ready rows', async t => {
  const { cli, calls } = server(() => ({ performance: { series: [] } }));
  const result = await cli('analytics', 'weekly', '--project-id', 'p', '--end', '2028-01-31');
  assert.deepEqual(calls, [{ name: 'get_project_performance', args: { project_id: 'p' } }]);
  assert.deepEqual(result.current, { from: '2028-01-25', to: '2028-01-31', observed: [] });
  const { file } = files(t, 'Date,Channel,Caption,Status,Time\n2028-01-02,Threads,"Hi, team",Ready,10:00\n2028-01-02,X,D,Draft,\nBAD,X,C,Ready,');
  const imported = record(await run(['import', 'csv', '--file', file, '--map', '{"Threads":["t"]}'], {},
    async () => assert.fail('No HTTP during CSV import')), 'import');
  const rows = records(imported.rows, 'rows');
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0]?.account_ids, ['t']);
  assert.equal(rows[0]?.caption, 'Hi, team');
  assert.equal(records(imported.skipped, 'skipped').length, 1);
  assert.equal(records(imported.review, 'review').length, 1);
});

test('an unchanged approval confirms the exact previews once, even when only the confirmation budget remains', async t => {
  const { file, state, args } = files(t);
  let remaining = 4;
  const { cli, schedules } = server(name => name === 'get_usage' ? usage(remaining) : undefined);
  const dry = await cli('campaign', 'dry-run', '--file', file);
  assert.equal(dry.actions, 4);
  assert.equal(schedules().length, 0);
  const preview = await cli('campaign', 'preview', ...args);
  assert.deepEqual(schedules().map(item => item.confirm), [false, false]);
  const journal = readFileSync(state, 'utf8');
  assert(!journal.includes(token) && !journal.includes('First'));
  assert.equal(statSync(state).mode & 0o777, 0o600);
  const approve = (...flags: string[]) => cli('campaign', 'approve', ...args, ...flags);
  const consent = ['--approval', text(preview.approval, 'approval')];
  await assert.rejects(approve('--approval', 'wrong'), /Approval/);
  writeFileSync(file, JSON.stringify(campaign).replace('First', 'Changed'));
  await assert.rejects(approve(...consent), /changed/);
  assert.equal(schedules().length, 2);
  writeFileSync(file, JSON.stringify(campaign));
  remaining = 2;
  assert.equal((await approve(...consent)).status, 'scheduled');
  await approve(...consent);
  assert.deepEqual(schedules().slice(2), schedules().slice(0, 2).map(args => ({ ...args, confirm: true })));
});

test('shortfalls, unsafe rows, local clashes and UTC-only clashes never lead to approval', async t => {
  const { args } = files(t);
  const limited = server(name => name === 'get_usage' ? usage(3) : undefined);
  assert.equal((await limited.cli('campaign', 'preview', ...args)).status, 'blocked');
  assert.equal(limited.schedules().length, 0);
  const { cli, schedules } = server(name => name === 'schedule_post'
    ? { status: 'preview', scheduled_for: { utc: '2028-01-02T09:00:00Z' } } : undefined);
  const unsafe = files(t, { ...campaign, rows: [{ ...campaign.rows[0], confirm: true }] });
  await assert.rejects(cli('campaign', 'preview', ...unsafe.args), /Unknown campaign/);
  const conflict = files(t, { ...campaign, rows: [campaign.rows[0], campaign.rows[0]] });
  assert.equal((await cli('campaign', 'preview', ...conflict.args)).status, 'blocked');
  assert.equal(schedules().length, 0);
  const result = await cli('campaign', 'preview', ...args);
  assert.equal(result.status, 'blocked');
  assert.equal(result.approval, undefined);
  assert.deepEqual(schedules().map(item => item.confirm), [false, false]);
});

test('a competing run, replaced preview or calendar timezone change cannot reuse approval', async t => {
  const { args, state } = files(t);
  let timezone = calendar.timezone;
  const { cli, schedules } = server(name => name === 'list_calendars'
    ? { calendars: [{ ...calendar, timezone }] } : undefined);
  const preview = () => cli('campaign', 'preview', ...args);
  const approve = (hash: unknown) => cli('campaign', 'approve', ...args, '--approval', text(hash, 'approval'));
  writeFileSync(`${state}.lock`, '');
  await assert.rejects(preview(), /Cannot lock/);
  rmSync(`${state}.lock`);
  const first = await preview();
  const latest = await preview();
  await assert.rejects(approve(first.approval), /Approval/);
  timezone = 'Europe/London';
  await assert.rejects(approve(latest.approval), /calendar or posting rules/);
  assert.equal(schedules().filter(item => item.confirm).length, 0);
});

test('timeout persists uncertainty before sending, reconciles, and never replays completed or uncertain rows', async t => {
  const { args, state } = files(t, { ...campaign, rows: [...campaign.rows, { ...campaign.rows[0], date: '2028-01-04' }] });
  let inFlight = '';
  const { calls, cli, schedules } = server((name, input) => {
    if (name === 'get_usage') return usage(6);
    if (name === 'schedule_post' && input.confirm && input.date === '2028-01-03') {
      inFlight = JSON.parse(readFileSync(state, 'utf8')).rows[1].status;
      throw new Error('timeout after sending');
    }
    if (name === 'list_calendars' && inFlight) return { calendars: [{ ...calendar, planned_posts: [
      { state: 'planned', date: '2028-01-03', time: '10:00:00', id: 'saved-2', account_ids: ['t'] },
      { state: 'planned', date: '2028-01-03', time: '10:00:00', id: 'wrong-account', account_ids: ['unknown'] },
    ] }] };
  });
  const preview = await cli('campaign', 'preview', ...args);
  const consent = ['--approval', text(preview.approval, 'approval')];
  const result = await cli('campaign', 'approve', ...args, ...consent);
  assert.equal(inFlight, 'uncertain');
  assert.equal(result.status, 'uncertain');
  assert.equal(calls.at(-1)?.name, 'list_calendars');
  assert.deepEqual(records(result.rows, 'rows').map(row => row.status), ['scheduled', 'uncertain', 'previewed']);
  for (const step of ['resume', 'approve', 'preview']) {
    assert.equal((await cli('campaign', step, ...args, ...step === 'approve' ? consent : [])).status, 'uncertain');
  }
  assert.equal(schedules().filter(item => item.confirm).length, 2);
  await assert.rejects(cli('campaign', 'resume', ...args, '--link', '2=other'), /No matching/);
  await assert.rejects(cli('campaign', 'resume', ...args, '--link', '2=wrong-account'), /destinations/);
  assert.equal((await cli('campaign', 'resume', ...args, '--link', '2=saved-2')).status, 'needs_preview');
  assert.equal(schedules().filter(item => item.confirm).length, 2);
  const outstanding = await cli('campaign', 'preview', ...args);
  await cli('campaign', 'approve', ...args, '--approval', text(outstanding.approval, 'approval'));
  assert.deepEqual(schedules().filter(item => item.confirm).map(item => item.date),
    ['2028-01-02', '2028-01-03', '2028-01-04']);
});

test('resuming a partial refusal only previews and approves outstanding rows', async t => {
  const { args } = files(t);
  let refused = false;
  const { cli, schedules } = server((name, input) => {
    if (name === 'schedule_post' && input.confirm && input.date === '2028-01-03' && !refused) {
      refused = true;
      return { status: 'too_close' };
    }
  });
  const send = async () => {
    const preview = await cli('campaign', 'preview', ...args);
    return cli('campaign', 'approve', ...args, '--approval', text(preview.approval, 'approval'));
  };
  assert.equal((await send()).status, 'refused');
  assert.equal((await send()).status, 'scheduled');
  assert.deepEqual(schedules().slice(-2).map(row => row.text), ['Second', 'Second']);
});

test('follow-ups require matching preview proof, with no token in the journal', async t => {
  const follow_ups = [{ account_id: 't', type: 'thread', text: 'Second part', delay_minutes: 5 }];
  const input = { ...campaign, rows: [{ ...campaign.rows[0], follow_ups }] };
  const { args, state } = files(t, input);
  const { cli, fetcher, schedules } = server((name, sent) => {
    if (name === 'get_posting_rules') return {
      accounts, platforms: [platform], follow_ups: {
        platforms: { threads: ['thread', 'first_comment'] }, max_steps: 10, max_delay_minutes: 1440,
      },
    };
    if (name === 'schedule_post' && !sent.confirm) return {
      status: 'preview', scheduled_for: { utc: '2028-01-02T09:00:00Z' }, follow_up_token: 'one-time-proof',
    };
  });
  const proof = await cli('campaign', 'preview', ...args);
  assert.equal(proof.approval_input, 'stdin');
  assert(!readFileSync(state, 'utf8').includes('one-time-proof'));
  const approval = text(proof.approval, 'approval');
  await assert.rejects(cli('campaign', 'approve', ...args, '--approval', approval), /stdin/);
  const client = await connect(token, fetcher);
  const approve = (proof: Fields) => runCampaign(client, 'approve', input, { path: state, approval, proof });
  await assert.rejects(approve(JSON.parse(JSON.stringify(proof).replace('one-time-proof', 'wrong-proof'))), /does not match/);
  assert.equal(schedules().length, 1);
  assert.equal((await approve(proof)).status, 'scheduled');
  assert.deepEqual(schedules()[0]?.follow_ups, follow_ups);
  assert.deepEqual(schedules()[1], { ...schedules()[0], confirm: true, follow_up_token: 'one-time-proof' });
  assert(!readFileSync(state, 'utf8').includes('one-time-proof'));
});

test('linking an uncertain row checks the saved replies without sending again', async t => {
  const reply = { account_id: 't', type: 'thread', text: 'Second part', delay_minutes: 5 };
  const input = { ...campaign, rows: [{ ...campaign.rows[0], follow_ups: [reply] }] };
  const { args, state } = files(t, input);
  const { cli, fetcher, schedules } = server((name, sent) => {
    if (name === 'get_posting_rules') return {
      accounts, platforms: [platform], follow_ups: { platforms: { threads: ['thread'] }, max_steps: 10, max_delay_minutes: 1440 },
    };
    if (name === 'schedule_post') {
      if (sent.confirm) throw new Error('timeout');
      return { status: 'preview', scheduled_for: { utc: '2028-01-02T09:00:00Z' }, follow_up_token: 'proof' };
    }
    if (name === 'list_calendars' && sent.follow_ups_for) return { calendars: [{ ...calendar, planned_posts: [{
      id: sent.follow_ups_for, date: '2028-01-02', time: '10:00', state: 'planned', account_ids: ['t'], follow_up_count: 1,
      follow_ups: [{ ...reply, delay_minutes: sent.follow_ups_for === 'original' ? 5 : 15, status: 'waiting' }],
    }] }] };
  });
  const proof = await cli('campaign', 'preview', ...args);
  const client = await connect(token, fetcher);
  const result = await runCampaign(client, 'approve', input, { path: state, approval: text(proof.approval, 'approval'), proof });
  assert.equal(result.status, 'uncertain');
  await assert.rejects(cli('campaign', 'resume', ...args, '--link', '1=changed'), /differ/);
  assert.equal((await cli('campaign', 'resume', ...args, '--link', '1=original')).status, 'scheduled');
  assert.equal(schedules().length, 2);
});

test('growth and target recovery calls are previews unless separately confirmed', async () => {
  const { cli, calls } = server(name => name === 'get_usage' ? {
    quotas: [{ key: 'mcp_actions_per_month', remaining: 0, spent_by: ['update_post'] }],
  } : undefined);
  await assert.rejects(cli('call', 'update_post', '--args', '{"post_target_id":"t","text":"Edit"}', '--confirm'),
    /No MCP actions remaining/);
  await cli('call', 'get_growth_plan', '--args', '{"project_id":"p"}');
  for (const [name, args] of [
    ['set_growth_schedule', { project_id: 'p', enabled: true }],
    ['reconcile_post_target', { post_target_id: 'target', remote_id: 'verified' }],
  ] as const) {
    await assert.rejects(cli('call', name, '--args', JSON.stringify({ ...args, confirm: true })), /--confirm/);
    await cli('call', name, '--args', JSON.stringify(args));
    await cli('call', name, '--args', JSON.stringify(args), '--confirm');
    assert.deepEqual(calls.filter(item => item.name === name).map(item => item.args),
      [{ ...args, confirm: false }, { ...args, confirm: true }]);
  }
});

test('video analysis and render approval are distinct and cannot be smuggled in JSON options', async () => {
  const { cli, calls } = server();
  const cmd = ['repurpose', '--video-id', 'v'];
  await assert.rejects(cli(...cmd, '--args', '{"confirmed":true}'), /dedicated/);
  await assert.rejects(cli(...cmd, '--args', '{"confirm_analysis":true}'), /dedicated/);
  await assert.rejects(cli(...cmd, '--args', '{"analysis_quote_id":"quote"}'), /dedicated/);
  await assert.rejects(cli(...cmd, '--confirm-analysis'), /--analysis-quote-id/);
  await assert.rejects(cli(...cmd, '--analysis-quote-id', 'quote'), /--confirm-analysis/);
  await assert.rejects(cli(...cmd, '--args', '{"duration_seconds":10}'), /duration_seconds/);
  await assert.rejects(cli(...cmd, '--confirm-analysis', '--confirm', '--preview-id', 'preview'), /separately/);
  await assert.rejects(cli(...cmd, '--confirm'), /--preview-id/);
  await cli(...cmd, '--args', '{"count":2}');
  await cli(...cmd, '--args', '{"count":2}', '--confirm-analysis', '--analysis-quote-id', 'quote');
  await cli(...cmd, '--args', '{"count":2}', '--confirm', '--preview-id', 'preview');
  assert.deepEqual(calls.filter(call => call.name === 'repurpose_video').map(call => call.args), [
    { video_id: 'v', count: 2, confirmed: false },
    { video_id: 'v', count: 2, confirmed: false, confirm_analysis: true, analysis_quote_id: 'quote' },
    { video_id: 'v', count: 2, confirmed: true, preview_id: 'preview' },
  ]);
});

test('analyze_video previews by default and confirms only with the quoted ID', async () => {
  const { cli, calls } = server();
  const cmd = ['call', 'analyze_video', '--args'];
  await assert.rejects(cli(...cmd, '{"video_id":"v","confirm_analysis":true}'), /--confirm/);
  await assert.rejects(cli(...cmd, '{"video_id":"v"}', '--confirm'), /analysis_quote_id/);
  await cli(...cmd, '{"video_id":"v"}');
  await cli(...cmd, '{"video_id":"v","analysis_quote_id":"quote"}', '--confirm');
  assert.deepEqual(calls.filter(call => call.name === 'analyze_video').map(call => call.args), [
    { video_id: 'v', confirm_analysis: false },
    { video_id: 'v', confirm_analysis: true, analysis_quote_id: 'quote' },
  ]);
});
