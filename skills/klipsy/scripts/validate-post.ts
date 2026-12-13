import assert from 'node:assert/strict';
import { record, records, strings, text } from './input.ts';

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const emoji = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{20E3}]/u;
const link = /https?:\/\/\S*[^\s.,;:!?)\]}'"]/gu;
const mention = /(?<![\p{L}\p{N}\p{M}_@=/])(@[a-z0-9_]+(?:[a-z0-9_.-]+[a-z0-9_]+)?)@[a-z0-9.-]+\.[a-z0-9-]+/giu;
const light = /[\u0000-\u10ff\u2000-\u200d\u2010-\u201f\u2032-\u2037]/u;

// Match Klipsy's editor counting methods. The actual limits come from get_posting_rules.
export function captionLength(platform: string, caption: string): number {
  if (['tiktok', 'telegram', 'discord', 'slack'].includes(platform)) return caption.length;
  if (platform === 'bluesky') return [...graphemes.segment(caption)].length;
  if (platform === 'mastodon') {
    return [...graphemes.segment(caption.replace(link, 'x'.repeat(23)).replace(mention, '$1'))].length;
  }
  if (platform !== 'x' && platform !== 'threads') return [...caption].length;
  const normalized = platform === 'x' ? caption.normalize('NFC').replace(link, 'x'.repeat(23)) : caption;
  let length = 0;
  for (const { segment } of graphemes.segment(normalized)) {
    if (emoji.test(segment)) length += platform === 'x' ? 2 : Buffer.byteLength(segment);
    else for (const char of segment) length += platform === 'x' && !light.test(char) ? 2 : 1;
  }
  return length;
}

type Fields = Record<string, unknown>;

function checkOptions(rule: Fields, settings: Fields, kind: string): string[] {
  const issues: string[] = [];
  const allowed = new Set(['account_id', 'caption']);
  for (const option of records(rule.options, 'options')) {
    const key = text(option.key, 'option.key');
    if (!strings(option.applies_to, 'applies_to').includes(kind)) continue;
    allowed.add(key);
    const value = settings[key];
    if (value == null) continue;
    if (option.type === 'boolean' && typeof value !== 'boolean') issues.push(`${key} must be true or false`);
    if (option.values && !strings(option.values, key).some(choice => choice === value)) issues.push(`Invalid ${key}`);
    if (option.type === 'boards') strings(value, key);
    if (option.type === 'url' && (typeof value !== 'string' || !URL.canParse(value) || !/^https?:\/\//i.test(value))) {
      issues.push(`Invalid ${key} URL`);
    }
  }
  if (rule.title) {
    allowed.add('title');
    const title = text(settings.title ?? '', 'title').trim();
    const spec = record(rule.title, 'title');
    if (strings(spec.required_for, 'required_for').includes(kind) && !title) issues.push('Missing title');
    assert(typeof spec.max_length === 'number', 'Missing title limit');
    if ([...title].length > spec.max_length) issues.push(`Title exceeds ${spec.max_length} characters`);
    if (strings(spec.forbidden_characters, 'forbidden_characters').some(char => title.includes(char))) {
      issues.push('Title contains forbidden characters');
    }
  }
  if (rule.platform === 'threads') {
    allowed.add('topic_tag');
    const tag = text(settings.topic_tag ?? '', 'topic_tag').trim();
    if (/[.&]/.test(tag) || [...tag].length > 50) issues.push('Invalid Threads topic tag');
  }
  if (rule.platform === 'mastodon') allowed.add('content_warning');
  if (rule.platform === 'tumblr') allowed.add('blog');
  if (rule.platform === 'discord' || rule.platform === 'slack') allowed.add('channel');
  if (rule.platform === 'tiktok') {
    const choices = record(rule.tiktok_choices, 'tiktok_choices');
    allowed.add('tiktok_delivery');
    const delivery = settings.tiktok_delivery;
    if (!strings(choices.delivery, 'delivery').some(choice => choice === delivery)) issues.push('Choose TikTok delivery');
    if (delivery === 'direct') {
      allowed.add('tiktok_music_confirmed');
      allowed.add('tiktok_privacy');
      if (settings.tiktok_music_confirmed !== true) issues.push('Missing TikTok music consent');
      if (!strings(choices.privacy, 'privacy').some(choice => choice === settings.tiktok_privacy)) {
        issues.push('Choose TikTok privacy');
      }
      if (settings.tiktok_privacy === 'private' && settings.brand_content === true) issues.push('Branded content cannot be private');
      for (const key of strings(choices.switches, 'switches')) {
        if (kind !== 'video' && ['allow_duet', 'allow_stitch'].includes(key)) continue;
        allowed.add(key);
        if (typeof settings[key] !== 'boolean') issues.push(`Choose ${key}`);
      }
    }
  }
  for (const key of Object.keys(settings)) {
    if (!allowed.has(key)) issues.push(`Unsupported setting: ${key}`);
  }
  return issues;
}

function checkFollowUps(value: unknown, spec: unknown, ids: string[], accounts: Fields[], overrides: Map<string, Fields>) {
  const errors = new Map<string, string[]>();
  if (value === undefined) return errors;
  const steps = records(value, 'follow_ups');
  const limits = record(spec, 'rules.follow_ups');
  const supported = record(limits.platforms, 'follow_ups.platforms');
  assert(typeof limits.max_steps === 'number' && steps.length > 0 && steps.length <= limits.max_steps, 'Invalid follow-up count');
  for (const [index, step] of steps.entries()) {
    const id = text(step.account_id, 'follow-up account_id');
    assert(ids.includes(id), 'Follow-up must target a selected account');
    assert(Object.keys(step).every(key => ['account_id', 'type', 'text', 'delay_minutes'].includes(key)),
      'Unexpected follow-up field');
    const account = accounts.find(item => item.account_id === id);
    const platform = text(account?.platform, 'follow-up platform');
    const type = text(step.type, 'follow-up type');
    const body = text(step.text, 'follow-up text').trim();
    const delay = step.delay_minutes;
    const issues = errors.get(id) ?? [];
    const label = `Follow-up ${index + 1}`;
    if (!strings(supported[platform] ?? [], 'supported replies').includes(type)) issues.push(`${label}: unsupported on ${platform}`);
    if (type === 'first_comment' && errors.has(id)) issues.push(`${label}: first comment must come first`);
    if (typeof delay !== 'number' || !Number.isSafeInteger(delay) || delay < 0
      || typeof limits.max_delay_minutes !== 'number' || delay > limits.max_delay_minutes) issues.push(`${label}: invalid delay`);
    if (!body || [...body].length > 5000) issues.push(`${label}: invalid text length`);
    if (platform !== 'facebook') {
      const max = record(account?.text_max_length, 'text_max_length').text;
      const warning = platform === 'mastodon' ? text(overrides.get(id)?.content_warning ?? '', 'content_warning') : '';
      if (typeof max === 'number' && captionLength(platform, body) + [...graphemes.segment(warning)].length > max) {
        issues.push(`${label}: over character limit`);
      }
      if (platform === 'bluesky' && Buffer.byteLength(body) > 3000) issues.push(`${label}: over byte limit`);
    }
    errors.set(id, issues);
  }
  return errors;
}

export function validatePost(input: unknown) {
  const { rules, post } = record(input, 'input');
  const source = record(rules, 'rules');
  const platforms = records(source.platforms, 'platforms');
  const accounts = records(source.accounts, 'accounts (request rules with project_id)');
  const draft = record(post, 'post');
  const ids = strings(draft.account_ids, 'account_ids');
  assert(ids.length && new Set(ids).size === ids.length, 'Select distinct accounts');
  const settings = records(draft.account_settings ?? [], 'account_settings');
  const overrides = new Map(settings.map(item => [text(item.account_id, 'account_id'), item]));
  assert(overrides.size === settings.length && [...overrides.keys()].every(id => ids.includes(id)),
    'Settings must refer to selected accounts only, once each');
  assert(draft.media_id == null || draft.studio_video_id == null, 'Attach only one image or video');
  for (const field of ['media_id', 'studio_video_id']) {
    if (draft[field] != null) assert(text(draft[field], field).trim(), `Missing ${field}`);
  }
  const kind = draft.media_id != null ? 'image' : draft.studio_video_id != null ? 'video' : 'text';
  const body = text(draft.text ?? '', 'text').replace(/\r\n?/g, '\n').trim();
  const replies = checkFollowUps(draft.follow_ups, source.follow_ups, ids, accounts, overrides);
  return ids.map(account_id => {
    const account = accounts.find(item => item.account_id === account_id);
    const rule = platforms.find(item => item.platform === account?.platform);
    if (!account || !rule || account.usable !== true) {
      return { account_id, issues: [account?.problem ?? 'Missing rules or unavailable account'] };
    }
    const platform = text(rule.platform, 'platform');
    const settings = overrides.get(account_id) ?? {};
    const caption = text(settings.caption ?? '', 'caption').trim() || body;
    const issues = [...checkOptions(rule, settings, kind), ...(replies.get(account_id) ?? [])];
    const warnings: string[] = [];
    if (!strings(account.content_kinds, 'account.content_kinds').includes(kind)
      || !strings(rule.content_kinds, 'content_kinds').includes(kind)) {
      return { account_id, platform, kind, issues: [...issues, `Cannot publish ${kind} on ${platform}`] };
    }
    const max = record(account.text_max_length, 'text_max_length')[kind];
    assert(typeof max === 'number' && Number.isSafeInteger(max), 'Missing account text limit');
    const warning = platform === 'mastodon' ? text(settings.content_warning ?? '', 'content_warning').trim() : '';
    if (!caption && (kind === 'text' || warning)) issues.push('Missing text');
    const length = captionLength(platform, caption) + [...graphemes.segment(warning)].length;
    if (length > max) issues.push(`Over limit by ${length - max}`);
    if ([...body].length > 5000 || [...caption].length > 5000) issues.push('Exceeds schedule_post input limit');
    if (platform === 'bluesky' && Buffer.byteLength(caption) > 3000) issues.push('Exceeds Bluesky UTF-8 byte limit');
    if (platform === 'instagram' && settings.placement === 'story' && caption) warnings.push('Story will omit caption');
    if (platform === 'instagram' && (caption.match(/(^|\s)#[\p{L}\p{N}_]+/gu)?.length ?? 0) > 5) warnings.push('More than five hashtags');
    if (platform === 'threads' && (caption.match(link)?.length ?? 0) > 5) warnings.push('More than five links');
    return { account_id, platform, kind, length, max, issues, warnings };
  });
}
