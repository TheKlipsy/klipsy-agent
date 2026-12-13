import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { record } from '../skills/klipsy/scripts/input.ts';
import { endpoint } from './mcp.ts';

const issuer = new URL(endpoint).origin;
const scope = 'mcp:use';
export type Browser = (url: string) => void | Promise<void>;
export type Session = { clientId: string; accessToken: string; refreshToken?: string; expiresAt: number };

export function validToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._~+/-]+=*$/.test(value);
}

export function showLink(url: string) {
  console.error(`Open this link in a browser on this computer to sign in:\n${url}`);
}

export function openBrowser(url: string) {
  console.error('Approve Klipsy CLI in your browser. If it does not open, cancel and run klipsy login --no-browser.');
  const windows = process.platform === 'win32';
  const executable = windows ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(executable, windows ? ['url.dll,FileProtocolHandler', url] : [url], { stdio: 'ignore' });
  child.once('error', () => showLink(url));
  child.once('exit', code => { if (code !== 0) showLink(url); });
  child.unref();
}

async function post(fetcher: typeof fetch, path: 'register' | 'token', body: string | URLSearchParams) {
  try {
    const response = await fetcher(`${issuer}/oauth/${path}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000), body,
      headers: {
        Accept: 'application/json',
        'Content-Type': typeof body === 'string' ? 'application/json' : 'application/x-www-form-urlencoded',
      },
    });
    const data = record(await response.json(), 'OAuth response');
    if (response.status === 400 && data.error === 'invalid_grant') return null;
    assert(response.ok, `Klipsy OAuth ${path} failed (HTTP ${response.status}). Run klipsy login.`);
    return data;
  } catch (error) {
    if (error instanceof assert.AssertionError) throw error;
    assert.fail(`Klipsy OAuth ${path} request or response failed. Run klipsy login.`);
  }
}

export async function exchange(fetcher: typeof fetch, clientId: string, grant: Record<string, string>) {
  const issued = Date.now();
  const reply = await post(fetcher, 'token', new URLSearchParams({ client_id: clientId, resource: endpoint, ...grant }));
  if (!reply) return null;
  const { access_token: accessToken, expires_in: seconds, token_type: type } = reply;
  const refreshToken = reply.refresh_token ?? grant.refresh_token;
  assert(typeof type === 'string' && type.toLowerCase() === 'bearer' && validToken(accessToken)
    && (refreshToken === undefined || validToken(refreshToken))
    && typeof seconds === 'number' && Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 86_400 * 365
    && (reply.scope === undefined || reply.scope === scope), 'Invalid Klipsy OAuth response. Run klipsy login.');
  return { clientId, accessToken, refreshToken, expiresAt: issued + seconds * 1000 };
}

export async function authorize(fetcher: typeof fetch, open: Browser) {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert(address && typeof address !== 'string', 'Unable to start the Klipsy login callback');
    const redirect = new URL(`http://127.0.0.1:${address.port}/callback`);
    const client = await post(fetcher, 'register', JSON.stringify({
      client_name: 'Klipsy CLI', redirect_uris: [redirect.href], token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope,
    }));
    const clientId = client?.client_id;
    assert(typeof clientId === 'string' && clientId.trim(), 'Invalid Klipsy OAuth registration');

    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const url = new URL('/oauth/authorize', issuer);
    url.search = new URLSearchParams({
      client_id: clientId, redirect_uri: redirect.href, response_type: 'code', scope, state, resource: endpoint,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    }).toString();

    const callback = Promise.withResolvers<string>();
    server.on('request', (request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('Referrer-Policy', 'no-referrer');
      response.setHeader('Content-Type', 'text/plain; charset=utf-8');
      response.setHeader('Connection', 'close');
      if (request.method !== 'GET' || request.headers.host !== redirect.host || !request.url?.startsWith('/callback?')) {
        response.writeHead(404).end();
        return;
      }
      const params = new URL(request.url, redirect).searchParams;
      if (params.getAll('state').length !== 1 || params.get('state') !== state) {
        response.writeHead(400).end('Invalid login state.');
        return;
      }
      const code = params.get('code');
      if (params.has('error') || !code || params.getAll('code').length !== 1) {
        response.writeHead(400).end('Login cancelled. Return to your terminal.');
        callback.reject(new assert.AssertionError({ message: 'Klipsy login denied or cancelled' }));
        return;
      }
      response.end('Return to your terminal to finish signing in. You can close this tab.');
      callback.resolve(code);
    });
    const timer = setTimeout(() => callback.reject(new assert.AssertionError({ message: 'Klipsy login timed out' })), 300_000);
    let code: string;
    try {
      void Promise.resolve().then(() => open(url.href)).catch(callback.reject);
      code = await callback.promise;
    } finally {
      clearTimeout(timer);
    }
    const session = await exchange(fetcher, clientId, {
      grant_type: 'authorization_code', redirect_uri: redirect.href, code_verifier: verifier, code,
    });
    assert(session, 'Klipsy login expired. Run klipsy login.');
    return session;
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
