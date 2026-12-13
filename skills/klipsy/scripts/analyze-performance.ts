import assert from 'node:assert/strict';
import { isDate, record, records, strings, text } from './input.ts';

const metrics = ['posts', 'views', 'likes', 'comments'] as const;
type Metric = typeof metrics[number];

// PHP encodes an empty associative array as [] rather than {}.
function map(value: unknown, field: string) {
  return Array.isArray(value) && value.length === 0 ? {} : record(value, field);
}

export function weeklyReport(input: unknown, end: string) {
  assert(isDate(end), 'Provide the last completed reporting day as YYYY-MM-DD');
  const performance = record(record(input, 'result').performance, 'performance');
  const available = map(performance.available_metrics ?? {}, 'available_metrics');
  const since = performance.tracked_since;
  assert(since == null || (typeof since === 'string' && isDate(since)), 'Invalid tracked_since');
  const days = new Map<string, Record<Metric, Record<string, unknown>>>();
  const platforms = new Set<string>();
  for (const day of records(performance.series, 'series')) {
    const date = text(day.date, 'date');
    assert(isDate(date) && !days.has(date), 'Invalid or repeated reporting date');
    const counters = {
      posts: map(day.posts, 'posts'), views: map(day.views, 'views'),
      likes: map(day.likes, 'likes'), comments: map(day.comments, 'comments'),
    };
    days.set(date, counters);
    if (since && date < since) continue;
    for (const counts of Object.values(counters)) {
      for (const [platform, count] of Object.entries(counts)) {
        assert(count === null || Number.isSafeInteger(count), `Invalid counter on ${date}`);
        platforms.add(platform);
      }
    }
  }
  const dates = Array.from({ length: 14 }, (_, i) =>
    new Date(Date.parse(end) + (i - 13) * 86400000).toISOString().slice(0, 10));
  function week(range: string[]) {
    const observed = range.filter(date => days.has(date) && (!since || date >= since));
    return { from: range[0], to: range.at(-1), observed };
  }
  const previous = week(dates.slice(0, 7));
  const current = week(dates.slice(7));
  const rows = [...platforms].sort().flatMap(platform => {
    const supported = Object.hasOwn(available, platform) ? strings(available[platform], 'available_metrics') : metrics;
    return metrics.map(metric => {
      function sum(week: typeof current) {
        if (week.observed.length !== 7 || !supported.includes(metric)) return null;
        let total = 0;
        for (const date of week.observed) {
          const value = days.get(date)?.[metric][platform];
          if (typeof value !== 'number') return null;
          total += value;
        }
        return total;
      }
      const now = sum(current);
      const before = sum(previous);
      const change = now === null || before === null ? null : now - before;
      const percent = change !== null && before !== null && before > 0
        ? Math.round(change / before * 1000) / 10 : null;
      return { platform, metric, current: now, previous: before, change, percent };
    });
  });
  return { current, previous, rows, note: performance.series_note ?? null };
}
