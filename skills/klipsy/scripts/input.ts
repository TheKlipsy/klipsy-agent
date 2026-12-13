import assert from 'node:assert/strict';

export function isDate(value: string): boolean {
  const time = Date.parse(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(time)
    && new Date(time).toISOString().slice(0, 10) === value;
}

// Compare local calendar labels only. The server's UTC previews settle DST transitions.
export function slotMinute(date: string, time: string): number {
  assert(isDate(date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(time), 'Expected calendar date and HH:MM time');
  return Date.parse(`${date}T${time}:00Z`) / 60000;
}

export const gapMinutes = 5;

export function record(value: unknown, field: string): Record<string, unknown> {
  assert(value !== null && typeof value === 'object' && !Array.isArray(value), `Expected ${field} object`);
  return value as Record<string, unknown>;
}

export function records(value: unknown, field: string) {
  assert(Array.isArray(value), `Expected ${field} array`);
  return value.map(item => record(item, field));
}

export function text(value: unknown, field: string): string {
  assert(typeof value === 'string', `Expected ${field} string`);
  return value;
}

export function strings(value: unknown, field: string): string[] {
  assert(Array.isArray(value) && value.every(item => typeof item === 'string' && item.trim()), `Expected ${field} strings`);
  return value;
}
