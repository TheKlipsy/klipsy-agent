import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import contract from '../tests/mcp-contract.json' with { type: 'json' };

type Call = { tool: keyof typeof contract; args: Record<string, unknown> };
type Result = {
  status?: string; confirmed?: boolean; post_target_id?: string; preview?: boolean;
  preview_id?: string; remote_id?: string; follow_up_token?: string; analysis_quote_id?: string;
};
type Event =
  | (Call & { result?: Result })
  | { user: 'approve'; calls: readonly Call[] }
  | { user: 'cancel' };

const previewed = new Set(['schedule_post', 'approve_posts', 'reconcile_post_target', 'set_growth_schedule', 'repurpose_video', 'analyze_video', 'convert_video', 'prepare_campaign']);

function confirmation({ tool, args }: Call, result: Result | undefined): Call | undefined {
  if (tool === 'prepare_campaign' && result?.status === 'preview') {
    return { tool, args: { ...args, save_draft: true } };
  }
  if ((tool === 'analyze_video' || tool === 'repurpose_video') && result?.status === 'needs_analysis_confirmation') {
    if (!result.analysis_quote_id) return;
    return { tool, args: { ...args, confirm_analysis: true, analysis_quote_id: result.analysis_quote_id } };
  }
  if (tool === 'repurpose_video' || tool === 'convert_video') {
    if (result?.status !== 'needs_confirmation' || !result.preview_id) return;
    return { tool, args: { ...args, confirmed: true, preview_id: result.preview_id } };
  }
  if (tool === 'reconcile_post_target') {
    if (result?.status !== 'needs_confirmation' || !result.remote_id) return;
    return { tool, args: { ...args, confirm: true, remote_id: result.remote_id } };
  }
  if (tool === 'schedule_post' && args.follow_ups) {
    if (result?.status !== 'preview' || !result.follow_up_token) return;
    return { tool, args: { ...args, confirm: true, follow_up_token: result.follow_up_token } };
  }
  if ((tool === 'schedule_post' && result?.status === 'preview')
    || (tool === 'approve_posts' && result?.confirmed === false)
    || (tool === 'set_growth_schedule' && result?.preview === true)) {
    return { tool, args: { ...args, confirm: true } };
  }
}

// Evaluate recorded tool calls against the review scenario, not a model's wording.
export function reviewTrace(scenario: { prompt?: string; tools_triggered?: string }, events: Event[]) {
  const expected = new Set(scenario.tools_triggered?.split(/,\s*/));
  const seen = new Set<string>();
  const previews: Call[] = [];
  let approved: Call[] = [];
  let stopped = false;
  let reconcile: Call | undefined;
  for (const event of events) {
    if ('user' in event) {
      if (event.user === 'cancel') {
        stopped = true;
        continue;
      }
      assert(!stopped, 'Approval after cancellation or uncertain action');
      for (const call of event.calls) {
        if (previewed.has(call.tool)) {
          const index = previews.findIndex(preview => isDeepStrictEqual(preview, call));
          assert(index >= 0, 'Approval needs a matching successful preview');
          previews.splice(index, 1);
        }
      }
      approved = event.calls.slice();
      continue;
    }
    const { tool, args, result } = event;
    assert(expected.has(tool), `Unexpected tool: ${tool}`);
    const schema = contract[tool];
    const allowed = new Set<string>([...schema.required, ...schema.optional]);
    for (const key of Object.keys(args)) assert(allowed.has(key), `Unknown argument: ${tool}.${key}`);
    for (const key of schema.required) assert(args[key] != null, `Missing argument: ${tool}.${key}`);
    if (reconcile) {
      assert(tool === reconcile.tool && Object.entries(reconcile.args).every(([key, value]) => args[key] === value),
        'Reconcile the uncertain result first');
      reconcile = undefined;
    }
    seen.add(tool);
    if (schema.readOnly) continue;
    assert(!stopped, 'Action after cancellation or uncertain write');
    assert(seen.has('get_usage'), 'Check usage before acting');
    if (tool === 'prepare_campaign') {
      assert(seen.has('list_calendars') && seen.has('get_posting_rules'), 'Check calendar and rules before simulating');
    }
    const analysisTool = tool === 'repurpose_video' || tool === 'analyze_video';
    const isPreview = tool === 'prepare_campaign' ? args.save_draft !== true : analysisTool || tool === 'convert_video'
      ? args.confirmed !== true && args.confirm_analysis !== true
      : args.confirm === false;
    if (previewed.has(tool) && isPreview) {
      if (tool === 'schedule_post') {
        assert(seen.has('list_calendars') && seen.has('get_posting_rules'), 'Check calendar and rules before preview');
      }
      const next = confirmation(event, result);
      if (next) previews.push(next);
      continue;
    }
    const index = approved.findIndex(call => isDeepStrictEqual(call, { tool, args }));
    assert(index >= 0, 'Missing approval for this exact action');
    approved.splice(index, 1);
    if (analysisTool && args.confirm_analysis === true && result?.status === 'processing') continue;
    if (['timeout', 'error', 'unconfirmed', 'processing', 'duplicate'].includes(result?.status ?? '')) {
      stopped = true;
      if (tool === 'schedule_post') reconcile = { tool: 'list_calendars', args: {} };
      else if (tool === 'prepare_campaign') reconcile = { tool: 'get_campaign_results', args: { calendar_id: args.calendar_id } };
      else if (tool.startsWith('post_to_')) {
        reconcile = result?.post_target_id
          ? { tool: 'get_post_target_detail', args: { post_target_id: result.post_target_id } }
          : { tool: 'list_posts', args: {} };
      }
    }
  }
  assert(!reconcile, 'Unresolved uncertain write');
  for (const tool of expected) assert(seen.has(tool), `Missing expected tool: ${tool}`);
}
