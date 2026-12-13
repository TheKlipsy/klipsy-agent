import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { weeklyReport } from '../skills/klipsy/scripts/analyze-performance.ts';
import { isDate, record, records, strings, text } from '../skills/klipsy/scripts/input.ts';
import { parseCalendar } from '../skills/klipsy/scripts/parse-calendar.ts';
import { remainingActions } from '../skills/klipsy/scripts/plan-batch.ts';
import { authentication, type AuthOptions } from './auth.ts';
import { campaign } from './campaign.ts';
import { clientInfo, connect, type Client, type Fields } from './mcp.ts';

export function exitCode(result: Fields): number {
  return result.success === false || ['blocked', 'uncertain', 'unconfirmed', 'refused', 'failed', 'duplicate'].includes(String(result.status)) ? 1 : 0;
}

const help = {
  usage: 'klipsy COMMAND [OPTIONS]',
  commands: [
    'login [--no-browser]', 'auth status', 'logout (local only)', '--version',
    'projects', 'accounts --project-id ID', 'calendars --project-id ID', 'usage',
    'analytics weekly --project-id ID --end YYYY-MM-DD',
    'growth brief --project-id ID --calendar-id ID [--targets POST_TARGET_ID,...] (targets request live comment pages)',
    'growth simulate --file FILE (check a draft week without saving)',
    'growth save --file FILE (private web review only, never schedules)',
    'growth results --calendar-id ID [--campaign-id ID]',
    'convert --video-id ID --platform PLATFORM [--confirm --preview-id ID]',
    'import csv --file FILE [--project-id ID --calendar-id ID --map JSON]',
    'campaign dry-run --file FILE',
    'campaign preview --file FILE --state FILE (metered; does not schedule)',
    'campaign approve --file FILE --state FILE --approval HASH|- (use preview JSON on stdin for follow-ups)',
    'campaign resume --file FILE --state FILE [--link ROW=POST_ID] (reconcile only)',
    'repurpose --video-id ID [--args JSON] [--confirm-analysis --analysis-quote-id ID | --confirm --preview-id ID]',
    'tools', 'call TOOL [--args JSON | --file FILE] [--confirm]',
  ],
  credentials: 'Run klipsy login. KLIPSY_MCP_KEY or KLIPSY_ACCESS_TOKEN overrides local login; never pass a secret on the command line.',
  input: 'Use --file - for stdin. CSV import, auth status and logout run offline.',
};

type Options = Record<string, string | boolean | undefined>;

function required(options: Options, name: string) {
  const value = options[name];
  assert(typeof value === 'string' && value.trim(), `Provide --${name}`);
  return value;
}

function read(file: string) {
  return readFileSync(file === '-' ? 0 : file, 'utf8');
}

function jsonArgs(options: Options) {
  assert(!(options.file && options.args), 'Choose --args or --file');
  const json = options.file !== undefined ? read(required(options, 'file')) : options.args ?? '{}';
  return record(JSON.parse(text(json, 'args')), 'JSON arguments');
}

function importCsv(options: Options) {
  const parsed = parseCalendar(read(required(options, 'file')));
  const map = record(JSON.parse(text(options.map ?? '{}', 'map')), 'map');
  const rows = parsed.filter(row => row.action === 'preview').map(row => ({
    ...row, account_ids: Object.hasOwn(map, row.channel) ? strings(map[row.channel], 'channel account IDs') : [],
  }));
  return {
    project_id: options['project-id'], calendar_id: options['calendar-id'], rows,
    review: parsed.filter(row => row.action === 'review'),
    skipped: parsed.filter(row => row.action === 'skip'),
  };
}

async function video(client: Client, options: Options, name: 'repurpose_video' | 'convert_video') {
  const video_id = required(options, 'video-id');
  const args: Fields = name === 'convert_video' ? { platform: required(options, 'platform') } : jsonArgs(options);
  for (const key of ['video_id', 'confirmed', 'confirm', 'confirm_analysis', 'analysis_quote_id', 'preview_id']) {
    assert(!Object.hasOwn(args, key), `Use dedicated flags instead of ${key} in --args`);
  }
  for (const [key, min, max] of [['count', 1, 5], ['duration_seconds', 15, 90]] as const) {
    const value = args[key];
    assert(value === undefined || (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max),
      `Expected ${key} to be an integer from ${min} to ${max}`);
  }
  const confirmed = options.confirm === true;
  assert(!options['preview-id'] || confirmed, 'Use --preview-id only with --confirm');
  assert(!options['confirm-analysis'] || !confirmed, 'Approve analysis and rendering separately');
  assert(!options['analysis-quote-id'] || options['confirm-analysis'], 'Use --analysis-quote-id only with --confirm-analysis');
  const input: Fields = { ...args, video_id, confirmed };
  if (confirmed) input.preview_id = required(options, 'preview-id');
  if (options['confirm-analysis']) {
    input.confirm_analysis = true;
    input.analysis_quote_id = required(options, 'analysis-quote-id');
  }
  client.validate(name, input);
  const usage = await client.call('get_usage');
  assert(record(usage.capabilities, 'capabilities').mcp_video_editing === true, 'Plan does not include MCP video editing');
  return client.call(name, input, true);
}

async function growth(client: Client, step: string | undefined, options: Options) {
  if (step === 'simulate' || step === 'save') {
    const input = jsonArgs(options);
    assert(!Object.hasOwn(input, 'save_draft'), 'Use growth save, not save_draft in the input file');
    return client.call('prepare_campaign', { ...input, save_draft: step === 'save' }, true);
  }
  const calendar_id = required(options, 'calendar-id');
  if (step === 'results') {
    const campaign_id = options['campaign-id'];
    return client.call('get_campaign_results', { calendar_id, ...(campaign_id ? { campaign_id } : {}) });
  }
  const project_id = required(options, 'project-id');
  const ids = options.targets === undefined ? [] : required(options, 'targets').split(',').map(id => id.trim());
  assert(ids.every(Boolean) && ids.length <= 5 && new Set(ids).size === ids.length, 'Provide up to five distinct post target IDs');
  const project = { project_id };
  const calendars = await client.call('list_calendars', project);
  const calendar = records(calendars.calendars, 'calendars').find(row => row.calendar_id === calendar_id);
  assert(calendar, 'Choose a calendar in this project');
  // Only the explicit targets option can contact a social provider. Fetch those pages last.
  return {
    project_id, calendar, usage: await client.call('get_usage'),
    rules: await client.call('get_posting_rules', project),
    context: await client.call('get_project_context', project),
    growth: await client.call('get_growth_plan', project),
    previous: await client.call('get_campaign_results', { calendar_id }),
    audience: ids.length ? await client.call('get_audience_insights', { project_id, post_target_ids: ids }) : null,
  };
}

export async function run(argv: string[], env: NodeJS.ProcessEnv, fetcher: typeof fetch, authOptions: AuthOptions = {}) {
  const [command, ...rest] = argv;
  if (!command || ['help', '--help', '-h'].includes(command)) return help;
  if (command === '--version' || command === '-v') return clientInfo;
  const verb = command === 'auth' ? rest.shift() : command;
  assert(verb && (command !== 'auth' || ['login', 'status', 'logout'].includes(verb)), 'Use auth login, auth status or auth logout');
  const sub = ['analytics', 'campaign', 'growth', 'import', 'call'].includes(verb) ? rest.shift() : undefined;
  const growthSteps = new Map([
    ['brief', ['project-id', 'calendar-id', 'targets']], ['results', ['calendar-id', 'campaign-id']],
    ['simulate', ['file']], ['save', ['file']],
  ]);
  if (verb === 'growth') assert(sub && growthSteps.has(sub), 'Use growth brief, simulate, save or results');
  const allowed: Record<string, string[]> = {
    login: ['no-browser'], status: [], logout: [],
    projects: [], accounts: ['project-id'], calendars: ['project-id'], usage: [], tools: [],
    analytics: ['project-id', 'end'], import: ['file', 'project-id', 'calendar-id', 'map'],
    campaign: ['file', 'state', 'approval', 'link'],
    growth: growthSteps.get(sub ?? '') ?? [],
    convert: ['video-id', 'platform', 'confirm', 'preview-id'],
    repurpose: ['video-id', 'args', 'file', 'confirm', 'confirm-analysis', 'analysis-quote-id', 'preview-id'],
    call: ['args', 'file', 'confirm'],
  };
  assert(Object.hasOwn(allowed, verb), 'Unknown command; run klipsy --help');
  const definitions = allowed[verb]!.map(name => [name, {
    type: name.startsWith('confirm') || name === 'no-browser' ? 'boolean' : 'string',
  }]);
  const { values, tokens } = parseArgs({ args: rest, options: Object.fromEntries(definitions), tokens: true });
  const names = tokens.filter(token => token.kind === 'option').map(token => token.name);
  assert(names.length === new Set(names).size, 'Do not repeat flags');
  const options = values as Options;
  if (verb === 'import') {
    assert(sub === 'csv', 'Use import csv');
    return importCsv(options);
  }
  const auth = authentication(env, fetcher, authOptions);
  const open = async () => connect(await auth.bearer(), fetcher);
  switch (verb) {
    case 'login': return auth.login(options['no-browser'] === true);
    case 'logout': return auth.logout();
    case 'status': return auth.status();
    case 'projects': return (await open()).call('list_projects');
    case 'accounts':
    case 'calendars': {
      const project_id = required(options, 'project-id');
      return (await open()).call(verb === 'accounts' ? 'list_connected_accounts' : 'list_calendars', { project_id });
    }
    case 'usage': return (await open()).call('get_usage');
    case 'analytics': {
      assert(sub === 'weekly', 'Use analytics weekly');
      const project_id = required(options, 'project-id');
      const end = required(options, 'end');
      assert(isDate(end), 'Supply the last completed reporting day as --end YYYY-MM-DD');
      const result = await (await open()).call('get_project_performance', { project_id });
      return weeklyReport(result, end);
    }
    case 'campaign': {
      assert(sub === 'dry-run' || sub === 'preview' || sub === 'approve' || sub === 'resume', 'Unknown campaign step');
      assert(options.approval !== '-' || options.file !== '-', 'Read either approval or campaign from stdin, not both');
      const input = JSON.parse(read(required(options, 'file')));
      assert(!options.approval || sub === 'approve', 'Only campaign approve accepts --approval');
      assert(!options.state || sub !== 'dry-run', 'A dry run does not use --state');
      assert(!options.link || sub === 'resume', 'Only campaign resume accepts --link');
      const path = sub !== 'dry-run' ? required(options, 'state') : undefined;
      const proof = options.approval === '-' ? record(JSON.parse(read('-')), 'reviewed preview') : undefined;
      const approval = proof ? text(proof.approval, 'approval') : sub === 'approve' ? required(options, 'approval') : undefined;
      const link = options.link ? required(options, 'link') : undefined;
      return campaign(await open(), sub, input, { path, approval, proof, link });
    }
    case 'growth': return growth(await open(), sub, options);
    case 'repurpose': return video(await open(), options, 'repurpose_video');
    case 'convert': return video(await open(), options, 'convert_video');
    case 'tools': return { tools: [...(await open()).tools.values()] };
    case 'call': {
      assert(sub && /^[a-z][a-z0-9_]*$/.test(sub), 'Provide a tool name');
      assert(!['schedule_post', 'approve_posts', 'repurpose_video', 'convert_video', 'prepare_campaign'].includes(sub),
        'Use the reviewed campaign, video or draft-review workflow instead of call');
      const args = jsonArgs(options);
      const client = await open();
      const previewable = ['set_growth_schedule', 'reconcile_post_target', 'analyze_video'].includes(sub);
      if (sub === 'analyze_video') {
        assert(client.schema(sub).keys.includes('analysis_quote_id'), 'This server does not support analysis quotes');
        assert(args.confirm_analysis === undefined, 'Use --confirm with the approved analysis_quote_id');
        if (options.confirm) text(args.analysis_quote_id, 'analysis_quote_id');
        args.confirm_analysis = options.confirm === true;
      } else if (previewable) {
        const confirm = options.confirm === true;
        assert(args.confirm === undefined || args.confirm === confirm, 'Use --confirm to confirm an unchanged preview');
        if (confirm && sub === 'reconcile_post_target') assert(text(args.remote_id, 'remote_id').trim(), 'Provide remote_id');
        args.confirm = confirm;
      }
      client.validate(sub, args);
      if (!client.schema(sub).readOnly) {
        assert(previewable || options.confirm === true, 'Non-read-only tool requires explicit --confirm');
        assert(remainingActions(await client.call('get_usage'), sub) !== 0, 'No MCP actions remaining');
      }
      return client.call(sub, args, previewable || options.confirm === true);
    }
  }
}
