#!/usr/bin/env node
import assert from 'node:assert/strict';
import { run } from './commands.ts';

function output(result: unknown) {
  const secrets = [process.env.KLIPSY_MCP_KEY, process.env.KLIPSY_ACCESS_TOKEN];
  return JSON.stringify(result, (_, value) => {
    if (typeof value !== 'string') return value;
    for (const secret of secrets) if (secret) value = value.replaceAll(secret, '[REDACTED]');
    return value;
  });
}

try {
  const result = await run(process.argv.slice(2), process.env, fetch);
  console.log(output(result));
  if (result && 'status' in result && ['blocked', 'uncertain', 'refused'].includes(String(result.status))) process.exitCode = 1;
} catch (error) {
  const message = error instanceof assert.AssertionError ? error.message
    : error instanceof SyntaxError ? 'Invalid JSON input'
    : error instanceof Error && error.message.startsWith('Klipsy MCP') ? error.message
    : 'Invalid flags, unreadable input or unavailable state file. Check klipsy --help.';
  console.error(output({ error: message }));
  process.exitCode = 1;
}
