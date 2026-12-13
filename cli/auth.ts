import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { authorize, exchange, openBrowser, showLink, validToken, type Browser, type Session } from './oauth.ts';

export type AuthOptions = { browser?: Browser; protect?: (token: string) => void };
const signIn = 'Run klipsy login or set KLIPSY_MCP_KEY or KLIPSY_ACCESS_TOKEN';
const invalid = 'Invalid Klipsy credentials. Run klipsy logout, then klipsy login.';

function override(env: NodeJS.ProcessEnv) {
  const keys = (['KLIPSY_MCP_KEY', 'KLIPSY_ACCESS_TOKEN'] as const).filter(key => env[key]);
  const key = keys[0];
  if (!key) return;
  const token = env[key];
  assert(keys.length === 1 && validToken(token),
    'Set exactly one of KLIPSY_MCP_KEY or KLIPSY_ACCESS_TOKEN to a valid bearer token');
  return { key, token };
}

function privatePath(path: string, directory = false) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  assert((directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1)
    && (!process.getuid || (stat.uid === process.getuid() && !(stat.mode & 0o077))),
    'Klipsy requires a private ~/.klipsy directory (0700) and credentials.json file (0600), without symlinks.');
  return true;
}

function expiring(session: Session) {
  return session.expiresAt <= Date.now() + 60_000;
}

export function authentication(env: NodeJS.ProcessEnv, fetcher: typeof fetch, options: AuthOptions) {
  const home = env.HOME || env.USERPROFILE || homedir();
  assert(isAbsolute(home), 'Klipsy requires an absolute home directory');
  const directory = join(home, '.klipsy');
  const path = join(directory, 'credentials.json');
  const lock = join(directory, 'refresh.lock');

  function read(): Session | undefined {
    if (!privatePath(directory, true) || !privatePath(path)) return;
    let saved: Session;
    try {
      saved = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      assert.fail(invalid);
    }
    assert(saved && typeof saved.clientId === 'string' && saved.clientId.trim() && validToken(saved.accessToken)
      && (saved.refreshToken === undefined || validToken(saved.refreshToken))
      && Number.isSafeInteger(saved.expiresAt) && saved.expiresAt > 0 && saved.expiresAt <= 8.64e15, invalid);
    return saved;
  }

  function save(session: Session) {
    const next = join(directory, `${randomUUID()}.json`);
    try {
      writeFileSync(next, JSON.stringify(session), { flag: 'wx', mode: 0o600, flush: true });
      renameSync(next, path);
    } finally {
      rmSync(next, { force: true });
    }
  }

  function status() {
    const source = override(env)?.key;
    if (source) return { status: 'configured', source };
    const saved = read();
    if (!saved) return { status: 'signed_out' };
    return {
      status: expiring(saved) ? 'expired' : 'configured', source: 'oauth',
      expires_at: new Date(saved.expiresAt).toISOString(), can_refresh: !!saved.refreshToken,
    };
  }

  async function login(manual: boolean) {
    assert(!override(env), 'Unset KLIPSY_MCP_KEY and KLIPSY_ACCESS_TOKEN before running klipsy login');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    privatePath(directory, true);
    privatePath(path);
    save(await authorize(fetcher, manual ? showLink : options.browser ?? openBrowser));
    rmSync(lock, { force: true });
    return status();
  }

  function logout() {
    if (privatePath(directory, true)) {
      rmSync(path, { force: true });
      rmSync(lock, { force: true });
    }
    return { status: 'logged_out', local_only: true, environment_override: !!(env.KLIPSY_ACCESS_TOKEN || env.KLIPSY_MCP_KEY) };
  }

  async function refresh(saved: Session) {
    assert(saved.refreshToken, `Klipsy login expired. ${signIn}`);
    // Passport rotates refresh tokens. A second process must not spend the same one.
    try {
      writeFileSync(lock, '', { flag: 'wx', mode: 0o600 });
    } catch {
      assert.fail('Cannot lock Klipsy login. Wait for another command to finish or run klipsy login.');
    }
    try {
      assert(read()?.refreshToken === saved.refreshToken, 'Klipsy login changed before refresh');
      const next = await exchange(fetcher, saved.clientId, {
        grant_type: 'refresh_token', refresh_token: saved.refreshToken,
      });
      assert(read()?.refreshToken === saved.refreshToken, 'Klipsy login changed during refresh');
      if (!next) {
        rmSync(path);
        assert.fail(`Klipsy login expired. ${signIn}`);
      }
      save(next);
      return next;
    } finally {
      rmSync(lock, { force: true });
    }
  }

  async function bearer() {
    const token = override(env)?.token;
    if (token) return token;
    const saved = read();
    assert(saved, signIn);
    const active = expiring(saved) ? await refresh(saved) : saved;
    options.protect?.(active.accessToken);
    if (active.refreshToken) options.protect?.(active.refreshToken);
    return active.accessToken;
  }

  return { login, logout, status, bearer };
}
