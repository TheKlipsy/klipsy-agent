#!/usr/bin/env node
import assert from 'node:assert/strict';
import { run } from './commands.ts';

const secrets = new Set([process.env.KLIPSY_MCP_KEY, process.env.KLIPSY_ACCESS_TOKEN]);

function output(result: unknown) {
  return JSON.stringify(result, (_, value) => {
    if (typeof value !== 'string') return value;
    for (const secret of secrets) if (secret) value = value.replaceAll(secret, '[REDACTED]');
    return value;
  });
}

try {
  const result = await run(process.argv.slice(2), process.env, fetch, { protect: token => secrets.add(token) });
  console.log(output(result));
  if (result && 'status' in result && ['blocked', 'uncertain', 'refused', 'failed'].includes(String(result.status))) process.exitCode = 1;
} catch (error) {
  const message = error instanceof assert.AssertionError ? error.message
    : error instanceof SyntaxError ? 'Invalid JSON input'
    : error instanceof Error && error.message.startsWith('Klipsy MCP') ? error.message
    : 'Invalid flags, unreadable input or unavailable state file. Check klipsy --help.';
  console.error(output({ error: message }));
  process.exitCode = 1;
}
