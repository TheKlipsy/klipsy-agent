import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { record, records, strings, text } from '../skills/klipsy/scripts/input.ts';

export const endpoint = 'https://theklipsy.com/mcp/klipsy';
const protocolVersion = '2025-06-18';
export type Fields = Record<string, unknown>;

const { name, version } = JSON.parse(readFileSync(findPackageJSON('.', import.meta.url)!, 'utf8'));
export const clientInfo = { name, version };

// A stream may contain notifications before the reply, and stay open after it.
async function reply(response: Response, id: number): Promise<Fields> {
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    return record(await response.json(), 'JSON-RPC response');
  }
  assert(response.body, 'Empty MCP stream');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += done ? '\n\n' : value;
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() ?? '';
      for (const event of events) {
        const data = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).trimStart()).join('\n');
        if (!data) continue;
        const message = record(JSON.parse(data), 'MCP event');
        if (message.id === id) return message;
      }
      if (done) throw new Error('Incomplete MCP stream');
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export async function connect(token: string, fetcher: typeof fetch) {
  const headers = new Headers({
    'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
    Authorization: `Bearer ${token}`,
  });
  let sequence = 0;
  async function rpc(method: string, params: Fields = {}): Promise<Fields> {
    const id = method === 'notifications/initialized' ? undefined : ++sequence;
    const signal = AbortSignal.timeout(60_000);
    try {
      const response = await fetcher(endpoint, {
        method: 'POST', redirect: 'error', signal, headers: new Headers(headers),
        body: JSON.stringify({ jsonrpc: '2.0', method, id, params }),
      });
      assert(response.ok, `Klipsy MCP HTTP ${response.status}${[401, 403].includes(response.status)
        ? ': run klipsy login or check your environment token and plan access' : ''}`);
      if (id === undefined) {
        await response.body?.cancel();
        return {};
      }
      const message = await reply(response, id);
      assert(message.jsonrpc === '2.0' && message.id === id && !message.error, `Invalid or failed MCP reply to ${method}`);
      if (method === 'initialize') {
        const session = response.headers.get('Mcp-Session-Id');
        if (session) headers.set('Mcp-Session-Id', session);
      }
      return record(message.result, 'MCP result');
    } catch (error) {
      if (error instanceof assert.AssertionError) throw error;
      throw new Error(signal.aborted ? 'Klipsy MCP request timed out' : 'Klipsy MCP connection or response failed');
    }
  }

  const server = await rpc('initialize', { protocolVersion, capabilities: {}, clientInfo });
  assert(server.protocolVersion === protocolVersion, 'Unsupported MCP protocol version');
  headers.set('MCP-Protocol-Version', protocolVersion);
  await rpc('notifications/initialized');

  const tools = new Map<string, Fields>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await rpc('tools/list', cursor ? { cursor } : {});
    for (const tool of records(page.tools, 'tools')) {
      const name = text(tool.name, 'tool name');
      assert(!tools.has(name), 'Duplicate MCP tool');
      tools.set(name, tool);
    }
    cursor = page.nextCursor == null ? undefined : text(page.nextCursor, 'cursor');
    if (cursor) {
      assert(!cursors.has(cursor) && cursors.size < 100, 'Invalid MCP tools pagination');
      cursors.add(cursor);
    }
  } while (cursor);

  function schema(name: string) {
    const tool = tools.get(name);
    assert(tool, `MCP tool unavailable: ${name}`);
    const input = record(tool.inputSchema, 'inputSchema');
    const properties = input.properties;
    const keys = Object.keys(Array.isArray(properties) && !properties.length ? {} : record(properties ?? {}, 'properties'));
    const readOnly = !Array.isArray(tool.annotations) && record(tool.annotations ?? {}, 'annotations').readOnlyHint === true;
    return { keys, required: strings(input.required ?? [], 'required'), readOnly };
  }
  function validate(name: string, args: Fields) {
    const { keys, required } = schema(name);
    for (const key of Object.keys(args)) assert(keys.includes(key), `Unknown argument for ${name}: ${key}`);
    for (const key of required) assert(args[key] != null, `Missing argument for ${name}: ${key}`);
  }
  async function call(name: string, args: Fields = {}, allowWrite = false): Promise<Fields> {
    validate(name, args);
    assert(allowWrite || schema(name).readOnly, `Tool ${name} is not advertised as read-only`);
    const result = await rpc('tools/call', { name, arguments: args });
    if (result.isError) {
      const reason = records(result.content ?? [], 'MCP error').find(item => item.type === 'text')?.text;
      const detail = typeof reason === 'string' ? `: ${reason.replaceAll(token, '[REDACTED]').slice(0, 1000)}` : '';
      throw new Error(`Klipsy MCP tool failed: ${name}${detail}`);
    }
    if (result.structuredContent != null) return record(result.structuredContent, name);
    const content = records(result.content, 'MCP content').find(item => item.type === 'text');
    const body = text(content?.text, 'MCP text');
    try {
      return record(JSON.parse(body), name);
    } catch {
      throw new Error(`Expected a structured MCP result for ${name}`);
    }
  }
  return { tools, schema, validate, call };
}

export type Client = Awaited<ReturnType<typeof connect>>;
