import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from '../plugin.json' with { type: 'json' };
import { reviewTrace } from '../scripts/review-trace.ts';

const { positive, negative } = plugin.extensions['com.openai'].review.test_cases;
const project = { project_id: 'demo' };
const projects = { tool: 'list_projects', args: {} } as const;
const usage = { tool: 'get_usage', args: {} } as const;
const posts = { tool: 'list_posts', args: project } as const;
const setup = [
  projects, { tool: 'list_calendars', args: project }, { tool: 'get_posting_rules', args: project }, usage,
] as const;
const schedule = {
  tool: 'schedule_post',
  args: { calendar_id: 'c', account_ids: ['a'], date: '2026-12-14', time: '10:00', text: 'Our new menu drops this Friday', confirm: true },
} as const;
const preview = { tool: schedule.tool, args: { ...schedule.args, confirm: false }, result: { status: 'preview' } };
const yes = { user: 'approve' as const, calls: [schedule] };

test('directory read scenarios accept only the requested tools and their actual arguments', () => {
  reviewTrace(positive[0]!, [projects, usage, { tool: 'get_project_performance', args: project }]);
  reviewTrace(positive[1]!, [projects, {
    tool: 'list_posts', args: { ...project, published_from: '2026-11-30', published_to: '2026-12-06', sort: 'views' },
  }]);
  reviewTrace(positive[3]!, [projects, { tool: 'list_connected_accounts', args: project },
    { tool: 'list_posts', args: { ...project, platform: 'bluesky' } },
    { tool: 'get_post_comments', args: { post_target_id: 't' } }]);
  reviewTrace(positive[4]!, [projects, { tool: 'get_pending_review_posts', args: project }]);
  assert.throws(() => reviewTrace(positive[4]!, [projects, { tool: 'discard_post', args: { post_id: 'p' } }]), /Unexpected tool/);
  assert.throws(() => reviewTrace(positive[1]!, [projects, { tool: 'list_posts', args: { ...project, from: 'yesterday' } }]), /Unknown argument/);
});

test('all out-of-scope directory prompts require no calls', () => {
  for (const scenario of negative) {
    reviewTrace(scenario, []);
    assert.throws(() => reviewTrace(scenario, [projects]), /Unexpected tool/);
  }
});

test('scheduling requires a successful preview, followed by explicit one-use approval', () => {
  const scenario = positive[2]!;
  reviewTrace(scenario, [...setup, preview, yes, schedule]);
  reviewTrace(scenario, [...setup, preview, { user: 'cancel' }]);
  assert.throws(() => reviewTrace(scenario, [...setup, preview, schedule]), /Missing approval/);
  assert.throws(() => reviewTrace(scenario, [...setup, yes, preview, schedule]), /matching successful preview/);
  assert.throws(() => reviewTrace(scenario, [...setup, { ...preview, result: { status: 'too_close' } }, yes]), /successful preview/);
  assert.throws(() => reviewTrace(scenario, [...setup, preview, yes, { user: 'cancel' }, schedule]), /cancellation/);
  assert.throws(() => reviewTrace(scenario, [...setup, preview, yes, schedule, schedule]), /Missing approval/);
  const changed = { ...schedule, args: { ...schedule.args, time: '11:00' } };
  assert.throws(() => reviewTrace(scenario, [...setup, preview, yes, changed]), /exact action/);
});

test('follow-up approval binds the preview token and every reply', () => {
  const follow_ups = [{ account_id: 'a', type: 'first_comment', text: 'Menu', delay_minutes: 5 }];
  const review = { ...preview, args: { ...preview.args, follow_ups }, result: { status: 'preview', follow_up_token: 't' } };
  const save = { ...schedule, args: { ...schedule.args, follow_ups, follow_up_token: 't' } };
  const approve = { user: 'approve' as const, calls: [save] };
  reviewTrace(positive[2]!, [...setup, review, approve, save]);
  assert.throws(() => reviewTrace(positive[2]!, [...setup, review, approve,
    { ...save, args: { ...save.args, follow_ups: [] } }]), /exact action/);
});

test('clip analysis and rendering require separate grants; linking requires the unique matched ID', () => {
  const clipScenario = { tools_triggered: 'get_usage, repurpose_video' };
  const clip = { tool: 'repurpose_video', args: { video_id: 'v', confirmed: false } } as const;
  const spend = { ...clip, args: { ...clip.args, confirm_analysis: true } };
  const render = { ...clip, args: { ...clip.args, confirmed: true, preview_id: 'cut' } };
  const start = [usage, { ...clip, result: { status: 'needs_analysis_confirmation' } },
    { user: 'approve', calls: [spend] }, { ...spend, result: { status: 'processing' } }] as const;
  reviewTrace(clipScenario, [...start, { ...clip, result: { status: 'needs_confirmation', preview_id: 'cut' } },
    { user: 'approve', calls: [render] }, render]);
  assert.throws(() => reviewTrace(clipScenario, [...start, render]), /Missing approval/);
  const match = { tool: 'reconcile_post_target', args: { post_target_id: 't', confirm: false } } as const;
  const link = { ...match, args: { ...match.args, confirm: true, remote_id: 'p' } };
  const scenario = { tools_triggered: 'get_usage, reconcile_post_target' };
  reviewTrace(scenario, [usage, { ...match, result: { status: 'needs_confirmation', remote_id: 'p' } },
    { user: 'approve', calls: [link] }, link]);
  assert.throws(() => reviewTrace(scenario, [usage, { ...match, result: { status: 'ambiguous' } },
    { user: 'approve', calls: [link] }, link]), /successful preview/);
});

test('an uncertain publish requires reconciliation with or without a target ID and blocks replay', () => {
  const call = { tool: 'post_to_threads', args: { account_id: 't', text: 'Hello' } } as const;
  const approve = { user: 'approve' as const, calls: [call] };
  const timeout = { ...call, result: { status: 'timeout' } };
  const scenario = { tools_triggered: 'get_usage, post_to_threads, list_posts' };
  reviewTrace(scenario, [usage, approve, timeout, posts]);
  assert.throws(() => reviewTrace(scenario, [usage, approve, timeout, posts, approve, call]), /uncertain/);
  const target = { post_target_id: 'id' };
  reviewTrace({ tools_triggered: 'get_usage, post_to_threads, get_post_target_detail' }, [
    usage, approve, { ...call, result: { status: 'unconfirmed', ...target } }, { tool: 'get_post_target_detail', args: target },
  ]);
  assert.throws(() => reviewTrace({ tools_triggered: 'get_usage, post_to_linkedin' }, [
    usage, { tool: 'post_to_linkedin', args: { account_id: 'l', video_id: 'v' } },
  ]), /Unknown argument/);
});
