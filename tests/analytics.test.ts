import assert from 'node:assert/strict';
import test from 'node:test';
import { weeklyReport } from '../skills/klipsy/scripts/analyze-performance.ts';

const series = Array.from({ length: 14 }, (_, i) => ({
  date: `2026-12-${String(i + 1).padStart(2, '0')}`,
  views: { threads: i < 7 ? 2 : 3, bluesky: 0 },
  likes: { threads: i < 7 ? 0 : 1 }, comments: [], posts: { threads: 1, bluesky: 1 },
}));
const performance = { series, available_metrics: { bluesky: ['likes', 'posts'] }, totals: { views: 999 } };
const end = '2026-12-14';

test('compares daily series, not totals, and separates zero from unavailable', () => {
  const { rows } = weeklyReport({ performance }, end);
  const get = (platform: string, metric: string) => rows.find(r => r.platform === platform && r.metric === metric);
  assert.deepEqual(get('threads', 'views'), {
    platform: 'threads', metric: 'views', previous: 14, current: 21, change: 7, percent: 50,
  });
  assert.equal(get('threads', 'likes')?.previous, 0);
  assert.equal(get('threads', 'likes')?.percent, null);
  assert.equal(get('bluesky', 'views')?.current, null);
  assert.equal(get('bluesky', 'likes')?.current, null);
});

test('never compares a partial week or fabricates an empty series', () => {
  for (const incomplete of [{ tracked_since: '2026-12-08' }, { series: series.slice(3) }]) {
    const report = weeklyReport({ performance: { ...performance, ...incomplete } }, end);
    assert(report.rows.every(row => row.previous === null && row.change === null));
    assert.equal(report.current.observed.length, 7);
  }
  const empty = weeklyReport({ performance: { series: [], available_metrics: [], series_note: 'No data' } }, end);
  assert.deepEqual(empty.rows, []);
  assert.equal(empty.note, 'No data');
  assert.throws(() => weeklyReport({ performance: { series: [...series, ...series] } }, end), /repeated/);
});
