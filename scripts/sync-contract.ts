import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

// Only keep public argument names and read-only hints, never descriptions or example data.
const { tools, nextCursor } = JSON.parse(readFileSync(0, 'utf8'));
assert(Array.isArray(tools) && !nextCursor, 'Supply the complete tools/list result, not one page');
const entries = new Map<string, string>();
for (const { name, inputSchema, annotations } of tools) {
  assert.match(name, /^[a-z][a-z0-9_]*$/);
  assert(!entries.has(name) && inputSchema.type === 'object', `Invalid tool: ${name}`);
  const args = Object.keys(inputSchema.properties ?? {}).sort();
  const required: string[] = inputSchema.required ?? [];
  assert(required.every(key => args.includes(key)), `Unknown required argument on ${name}`);
  const contract = {
    readOnly: annotations?.readOnlyHint === true,
    required: required.sort(),
    optional: args.filter(key => !required.includes(key)),
  };
  entries.set(name, `  "${name}": ${JSON.stringify(contract)}`);
}
assert(entries.has('schedule_post') && entries.has('start_video_edit'), 'Use the full server registry including Studio');
writeFileSync('tests/mcp-contract.json', `{\n${[...entries.values()].sort().join(',\n')}\n}\n`);
