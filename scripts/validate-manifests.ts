import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import plugin from '../plugin.json' with { type: 'json' };
import server from '../mcp.json' with { type: 'json' };
import claude from '../.claude-plugin/plugin.json' with { type: 'json' };
import marketplace from '../.claude-plugin/marketplace.json' with { type: 'json' };
import cursor from '../.cursor-plugin/plugin.json' with { type: 'json' };
import cursorServer from '../.cursor-plugin/mcp.json' with { type: 'json' };
import gemini from '../gemini-extension.json' with { type: 'json' };
import contract from '../tests/mcp-contract.json' with { type: 'json' };

const endpoint = 'https://theklipsy.com/mcp/klipsy';
for (const url of [server.mcpServers.klipsy.url, claude.mcpServers.klipsy.url, cursorServer.klipsy.url, gemini.mcpServers.klipsy.httpUrl]) {
  assert.equal(url, endpoint, 'Incorrect MCP endpoint');
}
assert.equal(server.mcpServers.klipsy.type, 'streamable-http');
assert.equal(claude.mcpServers.klipsy.type, 'http');
assert.equal(cursorServer.klipsy.type, 'http');
assert.equal(server.mcpServers.klipsy.extensions['com.openai'].auth.type, 'oauth');
for (const client of [plugin, claude, cursor, gemini]) {
  assert.equal(client.name, 'klipsy');
  assert.equal(client.version, marketplace.metadata.version, `${client.description}: release version differs`);
}
assert(marketplace.plugins.some(entry => entry.name === plugin.name && entry.source === './'));
for (const client of [claude, cursor]) assert.deepEqual(client.skills, ['./skills/klipsy']);
assert.equal(gemini.contextFileName, 'SKILL.md');
const skill = readFileSync(gemini.contextFileName, 'utf8');
assert.match(skill, /^---\nname: klipsy\ndescription: .+\n/);
assert(skill.includes(endpoint));

const { interface: listing, review } = plugin.extensions['com.openai'];
function fits(field: string, value: string, limit: number) {
  assert(value.trim() && [...value].length <= limit, `Missing or oversized ${field}`);
}
fits('display name', listing.displayName, 30);
fits('short description', listing.shortDescription, 30);
fits('long description', listing.longDescription, 4000);
fits('developer name', listing.developerName, 80);
assert(listing.defaultPrompt.length <= 3);
for (const prompt of listing.defaultPrompt) fits('default prompt', prompt, 128);
for (const file of [listing.logo, listing.composerIcon]) assert(statSync(file).isFile());
assert.equal(review.test_cases.positive.length, 5);
assert.equal(review.test_cases.negative.length, 3);

function checkTool(name: string) {
  assert(Object.hasOwn(contract, name), `Unknown Klipsy tool: ${name}`);
}
for (const example of review.test_cases.positive) {
  for (const name of example.tools_triggered.split(/,\s*/)) checkTool(name);
}
const verbs = new Set(Object.keys(contract).map(name => name.split('_')[0]));
const responseFields = new Set(['upload_url', 'reply_to_user_now', 'retry_after_seconds']);
for (const [, name] of skill.matchAll(/`([a-z]+_[a-z_]+)`/g)) {
  if (!name || responseFields.has(name)) continue;
  const verb = name.split('_')[0];
  if (verb === 'post' ? name.startsWith('post_to_') : verbs.has(verb)) checkTool(name);
}
