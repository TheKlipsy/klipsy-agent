import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { run } from '../cli/commands.ts';

const offline = async () => assert.fail('Unexpected HTTP request');
const origin = 'https://theklipsy.com';
const resource = `${origin}/mcp/klipsy`;
const expired = { clientId: 'client', accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt: 1 };

function home(t: TestContext) {
  const HOME = resolve('tests', `.auth-${randomUUID()}`);
  const directory = join(HOME, '.klipsy');
  const file = join(directory, 'credentials.json');
  mkdirSync(HOME, { mode: 0o700 });
  t.after(() => rmSync(HOME, { recursive: true, force: true }));
  function save(data: unknown) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
  }
  return { env: { HOME }, directory, file, save };
}

test('browser sign-in registers a public loopback client and exchanges only a matching callback with S256', async t => {
  const { env, directory, file } = home(t);
  const requests: string[] = [];
  let redirect = '';
  let challenge = '';
  const fetcher: typeof fetch = async (url, init) => {
    requests.push(String(url));
    assert.equal(init?.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert(init.signal);
    const headers = new Headers(init.headers);
    assert(!headers.has('Authorization'));
    if (url === `${origin}/oauth/register`) {
      assert.equal(headers.get('Content-Type'), 'application/json');
      const registration = JSON.parse(String(init.body));
      assert.equal(registration.token_endpoint_auth_method, 'none');
      assert.deepEqual(registration.grant_types, ['authorization_code', 'refresh_token']);
      assert.equal(registration.redirect_uris.length, 1);
      redirect = registration.redirect_uris[0];
      assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
      return Response.json({ client_id: 'client', scope: 'mcp:use', redirect_uris: [redirect] }, { status: 201 });
    }
    assert.equal(headers.get('Content-Type'), 'application/x-www-form-urlencoded');
    assert(init.body instanceof URLSearchParams);
    const verifier = init.body.get('code_verifier')!;
    assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
    assert.equal(createHash('sha256').update(verifier).digest('base64url'), challenge);
    assert.deepEqual(Object.fromEntries(init.body), {
      grant_type: 'authorization_code', code: 'test-code', client_id: 'client', code_verifier: verifier,
      redirect_uri: redirect, resource,
    });
    return Response.json({ token_type: 'Bearer', access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 259200 });
  };
  async function browser(link: string) {
    const url = new URL(link);
    assert.equal(url.origin + url.pathname, `${origin}/oauth/authorize`);
    const params = url.searchParams;
    const state = params.get('state')!;
    challenge = params.get('code_challenge')!;
    assert.match(state, /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(Object.fromEntries(params), {
      response_type: 'code', client_id: 'client', scope: 'mcp:use', redirect_uri: redirect, resource,
      state, code_challenge_method: 'S256', code_challenge: challenge,
    });
    assert.equal((await fetch(`${redirect}?state=unrelated&code=ignored`)).status, 400);
    assert.equal((await fetch(`${redirect}?state=${state}&state=other&code=ignored`)).status, 400);
    assert.equal((await fetch(`${redirect}/other?state=${state}&code=ignored`)).status, 404);
    await fetch(`${redirect}?state=${state}&code=test-code`);
  }

  const result = await run(['login'], env, fetcher, { browser });
  assert.deepEqual(requests, [`${origin}/oauth/register`, `${origin}/oauth/token`]);
  assert.deepEqual(await run(['auth', 'status'], env, offline), result);
  assert.doesNotMatch(JSON.stringify(result), /test-access|test-refresh|test-code/);
  assert.equal(statSync(directory).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert(saved.expiresAt > Date.now() + 2 * 86_400_000);
  assert.deepEqual(saved, { clientId: 'client', accessToken: 'test-access', refreshToken: 'test-refresh', expiresAt: saved.expiresAt });
  await run(['logout'], env, offline);
  assert(!existsSync(file));
  assert.deepEqual(await run(['auth', 'status'], env, offline), { status: 'signed_out' });
  await run(['logout'], env, offline);
});

test('denying consent never requests tokens or replaces an existing login', async t => {
  const { env, file, save } = home(t);
  save(expired);
  const register: typeof fetch = async url => {
    assert.equal(url, `${origin}/oauth/register`);
    return Response.json({ client_id: 'client' });
  };
  const browser = async (link: string) => {
    const params = new URL(link).searchParams;
    const callback = params.get('redirect_uri')!;
    assert.match(callback, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    await fetch(`${callback}?state=${params.get('state')}&error=access_denied`);
  };
  await assert.rejects(run(['auth', 'login'], env, register, { browser }), /denied/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), expired);
});

test('expired credentials rotate once before MCP; fresh tokens are reused, never retried on HTTP 401', async t => {
  const { env, file, save } = home(t);
  save(expired);
  const calls: string[] = [];
  const protectedValues = new Set<string>();
  const fetcher: typeof fetch = async (url, init) => {
    calls.push(String(url));
    if (url === `${origin}/oauth/token`) {
      assert(init?.body instanceof URLSearchParams);
      assert.deepEqual(Object.fromEntries(init.body), {
        client_id: 'client', grant_type: 'refresh_token', refresh_token: 'old-refresh', resource,
      });
      await assert.rejects(run(['projects'], env, offline), /lock/);
      return Response.json({ token_type: 'Bearer', access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600 });
    }
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer new-access');
    return new Response(null, { status: 401 });
  };
  for (let i = 0; i < 2; i++) {
    await assert.rejects(run(['projects'], env, fetcher, { protect: value => protectedValues.add(value) }), /401/);
  }
  assert.deepEqual(protectedValues, new Set(['new-access', 'new-refresh']));
  assert.deepEqual(calls, [`${origin}/oauth/token`, resource, resource]);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).refreshToken, 'new-refresh');
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('a transient refresh failure preserves credentials; a rejected grant requires new consent', async t => {
  const { env, file, save } = home(t);
  save(expired);
  await assert.rejects(run(['projects'], env, async () => Response.json({}, { status: 503 })), /503/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), expired);
  await assert.rejects(run(['projects'], env, async () => Response.json({ error: 'invalid_grant' }, { status: 400 })), /login/);
  assert(!existsSync(file));
  save({ ...expired, refreshToken: undefined });
  await assert.rejects(run(['projects'], env, offline), /login/);
});

test('logout cannot be undone by a pending refresh', async t => {
  const { env, file, save } = home(t);
  save(expired);
  await assert.rejects(run(['projects'], env, async url => {
    assert.equal(url, `${origin}/oauth/token`);
    await run(['logout'], env, offline);
    return Response.json({ token_type: 'Bearer', access_token: 'replacement', expires_in: 3600 });
  }), /changed during refresh/);
  assert(!existsSync(file));
});

test('one environment token takes precedence, without disk refresh or browser sign-in', async t => {
  const { env, file, save } = home(t);
  save(expired);
  const override = { ...env, KLIPSY_ACCESS_TOKEN: 'from-env' };
  assert.deepEqual(await run(['auth', 'status'], override, offline), { status: 'configured', source: 'KLIPSY_ACCESS_TOKEN' });
  await assert.rejects(run(['projects'], override, async (url, init) => {
    assert.equal(url, resource);
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer from-env');
    return new Response(null, { status: 403 });
  }), /403/);
  await assert.rejects(run(['login'], override, offline), /Unset/);
  await assert.rejects(run(['projects'], { ...override, KLIPSY_MCP_KEY: 'other' }, offline), /exactly one/);
  await assert.rejects(run(['projects'], { ...env, KLIPSY_MCP_KEY: 'invalid bearer' }, offline), /valid bearer/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), expired);
  await run(['logout'], override, offline);
  assert(!existsSync(file));
  assert.deepEqual(await run(['auth', 'status'], override, offline), { status: 'configured', source: 'KLIPSY_ACCESS_TOKEN' });
});

test('untrusted credential files and directories are refused without sending a request', async t => {
  const { env, directory, file, save } = home(t);
  save(expired);
  chmodSync(file, 0o644);
  await assert.rejects(run(['projects'], env, offline), /private/);
  rmSync(file);
  symlinkSync(join(env.HOME, 'unrelated'), file);
  await assert.rejects(run(['projects'], env, offline), /private/);
  await run(['logout'], env, offline);
  chmodSync(directory, 0o755);
  await assert.rejects(run(['login'], env, offline), /private/);
});
