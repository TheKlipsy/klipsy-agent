import assert from 'node:assert/strict';
import test from 'node:test';
import { captionLength, validatePost } from '../skills/klipsy/scripts/validate-post.ts';

function platform(name: string, limits: Record<string, number>) {
  return { platform: name, text_max_length: limits, content_kinds: Object.keys(limits), options: [] };
}

const platforms = [
  platform('linkedin', { text: 3000, image: 3000 }),
  platform('x', { text: 24, video: 280 }),
  platform('bluesky', { text: 300 }),
  platform('mastodon', { text: 10 }),
  { ...platform('instagram', { image: 2200 }), options: [
    { key: 'placement', type: 'select', values: ['reel', 'story'], applies_to: ['image'] },
  ] },
  { ...platform('youtube', { video: 5000 }), title: { required_for: ['video'], max_length: 100, forbidden_characters: ['<', '>'] } },
  { ...platform('tiktok', { video: 2200, image: 4000 }), tiktok_choices: {
    delivery: ['direct', 'draft'], privacy: ['private', 'public'],
    switches: ['allow_comment', 'allow_duet', 'allow_stitch', 'brand_organic', 'brand_content'],
  } },
];
const accounts = platforms.map(rule => ({ ...rule, account_id: rule.platform, usable: true }));
const rules = { platforms, accounts };

test('counts links, remote mentions, normalized text, emoji clusters and UTF-16 as the editor does', () => {
  assert.equal(captionLength('x', 'e\u0301😀日 https://x.co.'), 30);
  assert.equal(captionLength('threads', 'é😀'), 5);
  assert.equal(captionLength('telegram', '😀'), 2);
  assert.equal(captionLength('mastodon', '@ann@example.com https://example.com!'), 29);
  assert.equal(captionLength('bluesky', '👨‍👩‍👧‍👦🇨🇦'), 2);
});

test('reports incompatible media per destination and requires a valid YouTube title', () => {
  const post = { studio_video_id: 'v', account_ids: ['linkedin', 'youtube', 'x'] };
  const checks = validatePost({ rules, post });
  assert.match(checks[0]?.issues.join() ?? '', /Cannot publish video/);
  assert.deepEqual(checks[1]?.issues, ['Missing title']);
  assert.deepEqual(checks[2]?.issues, []);
  const account_settings = [{ account_id: 'youtube', title: '<not allowed>' }];
  assert.match(validatePost({ rules, post: { ...post, account_settings } })[1]?.issues.join() ?? '', /forbidden/);
  assert.throws(() => validatePost({ rules, post: { ...post, media_id: 'i' } }), /only one/);
});

test('uses the returned account limit, counts per-account overrides and flags unavailable targets', () => {
  const post = { account_ids: ['x', 'mastodon', 'unknown'], text: 'https://example.com 😀', account_settings: [
    { account_id: 'mastodon', caption: '123456789', content_warning: 'Hi' },
  ] };
  const checks = validatePost({ rules, post });
  assert.deepEqual(checks[0]?.issues, ['Over limit by 2']);
  assert.deepEqual(checks[1]?.issues, ['Over limit by 1']);
  assert.match(checks[2]?.issues.join() ?? '', /unavailable/);
  const paused = { ...accounts[1], usable: false, problem: 'Reconnect' };
  assert.deepEqual(validatePost({ rules: { platforms, accounts: [paused] }, post })[0]?.issues, ['Reconnect']);
  assert.throws(() => validatePost({ rules, post: { ...post, account_ids: ['x'] } }), /selected accounts/);
});

test('rejects unavailable replies, missing delays and excessive reply bytes before scheduling', () => {
  const spec = { platforms: { bluesky: ['thread'] }, max_steps: 10, max_delay_minutes: 1440 };
  const check = (id: string, step: object) => validatePost({
    rules: { ...rules, follow_ups: spec },
    post: { account_ids: [id], text: 'Root', follow_ups: [{ account_id: id, type: 'thread', text: 'Reply', ...step }] },
  })[0]?.issues.join() ?? '';
  assert.match(check('x', { delay_minutes: 0 }), /unsupported on x/);
  assert.match(check('bluesky', {}), /invalid delay/);
  assert.match(check('bluesky', { delay_minutes: 1, text: '👨‍👩‍👧‍👦'.repeat(121) }), /byte limit/);
  assert.throws(() => check('bluesky', { delay_minutes: 0, confirm: true }), /Unexpected follow-up/);
});

test('TikTok direct needs explicit choices; false is a choice and a draft is not direct', () => {
  const check = (settings: object) => validatePost({ rules, post: {
    account_ids: ['tiktok'], studio_video_id: 'v', account_settings: [{ account_id: 'tiktok', ...settings }],
  } })[0]?.issues;
  const choices = { tiktok_delivery: 'direct', tiktok_privacy: 'private', allow_comment: false,
    brand_content: false, brand_organic: false, allow_duet: false, allow_stitch: false };
  assert.deepEqual(check(choices), ['Missing TikTok music consent']);
  assert.deepEqual(check({ ...choices, tiktok_music_confirmed: true }), []);
  assert(check({ ...choices, brand_content: true })?.includes('Branded content cannot be private'));
  assert(check({ tiktok_delivery: 'direct' })?.includes('Choose allow_duet'));
  assert.deepEqual(check({ tiktok_delivery: 'draft' }), []);
});

test('flags excess bytes below the grapheme limit and surfaces Instagram restrictions', () => {
  const post = { account_ids: ['bluesky'], text: '👨‍👩‍👧‍👦'.repeat(121) };
  assert.deepEqual(validatePost({ rules, post })[0]?.issues, ['Exceeds Bluesky UTF-8 byte limit']);
  const [image] = validatePost({ rules, post: {
    account_ids: ['instagram'], media_id: 'i', text: '#one #two #three #four #five #six',
    account_settings: [{ account_id: 'instagram', placement: 'invalid' }],
  } });
  assert.deepEqual(image?.warnings, ['More than five hashtags']);
  assert.deepEqual(image?.issues, ['Invalid placement']);
});
