import assert from 'node:assert/strict';
import { gapMinutes, isDate, slotMinute } from './input.ts';

function csvRows(input: string): string[][] {
  const csv = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  // The delimiter is outside the quoted field, so embedded newlines stay in the caption.
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n?|\n|$)/y;
  do {
    const match = field.exec(csv);
    assert(match, `Malformed CSV quoting at record ${rows.length + 1}`);
    row.push(match[1]?.replaceAll('""', '"') ?? match[2] ?? '');
    if (match[3] === ',') continue;
    rows.push(row);
    row = [];
  } while (field.lastIndex < csv.length || row.length);
  return rows;
}

export function parseCalendar(csv: string) {
  const [header, ...rows] = csvRows(csv);
  const columns = header?.map(key => key.trim().toLowerCase()) ?? [];
  const required = ['date', 'channel', 'caption', 'status'];
  assert(required.every(key => columns.includes(key)) && new Set(columns).size === columns.length
    && columns.every(key => required.includes(key) || key === 'time'),
  'Expected Date,Channel,Caption,Status and optionally Time; no duplicate or extra columns');

  const candidates = new Map<string, { date: string; time: string | null; issues: string[] }[]>();
  const result = rows.map((values, index) => {
    const get = (key: string) => values[columns.indexOf(key)] ?? '';
    const date = get('date').trim();
    const channel = get('channel').trim();
    const caption = get('caption');
    const time = get('time').trim() || null;
    const status = get('status').trim().toLowerCase();
    const issues: string[] = [];
    const row = { row: index + 2, date, time, channel, caption, status, issues };
    if (values.every(v => !v.trim())) return row;
    if (values.length !== columns.length) issues.push('Wrong number of fields');
    if (['idea', 'draft', 'published'].includes(status)) return row;
    if (status !== 'ready') issues.push('Unknown status');
    if (!isDate(date)) issues.push('Expected a valid YYYY-MM-DD date');
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) issues.push('Expected HH:MM local time');
    if (!channel || !caption.trim()) issues.push('Missing channel or caption');
    if ([caption, channel].some(value => /^'\s*[=+\-@]/u.test(value))) issues.push('Check spreadsheet escape with user');
    if (issues.length) return row;

    const key = channel.toLowerCase();
    const peers = candidates.get(key) ?? [];
    peers.push(row);
    candidates.set(key, peers);
    return row;
  });
  for (const peers of candidates.values()) {
    const unresolved = new Set(peers.filter(row => !row.time).map(row => row.date));
    const timed = new Map<number, string[]>();
    const issue = 'Possible duplicate or conflicting time on this channel';
    const dates = new Map<string, string[]>();
    for (const { date, time, issues } of peers) {
      const others = new Set<string[]>();
      if (unresolved.has(date)) {
        const peer = dates.get(date);
        if (peer) others.add(peer);
        dates.set(date, issues);
      }
      if (time) {
        const minute = slotMinute(date, time);
        for (let offset = 1 - gapMinutes; offset < gapMinutes; offset++) {
          const peer = timed.get(minute + offset);
          if (peer) others.add(peer);
        }
        timed.set(minute, issues);
      }
      if (others.size) issues.push(issue);
      for (const peer of others) if (!peer.includes(issue)) peer.push(issue);
    }
  }
  return result.map(row => ({
    ...row, action: row.issues.length ? 'review' : row.status === 'ready' ? 'preview' : 'skip',
  }));
}
