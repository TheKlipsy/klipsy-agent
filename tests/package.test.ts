import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import manifest from '../package.json' with { type: 'json' };

test('the public tarball installs offline and runs without the source tree or install scripts', t => {
  const prefix = resolve('tests', `.packed-${randomUUID()}`);
  mkdirSync(prefix, { mode: 0o700 });
  t.after(() => rmSync(prefix, { recursive: true, force: true }));
  function npm(command: 'pack' | 'install', ...args: string[]) {
    // npm publish --dry-run passes its flag to prepublishOnly. These offline
    // steps need a real archive and executable inside the temporary prefix.
    return execFileSync('npm', ['--offline', '--no-dry-run', '--loglevel=error', '--no-audit', '--no-fund', command, ...args], { encoding: 'utf8' });
  }
  const [packed] = JSON.parse(npm('pack', '--json', '--pack-destination', prefix));
  assert.deepEqual(packed.files.map((file: { path: string }) => file.path).sort(),
    ['package.json', 'README.md', 'LICENSE', ...manifest.files].sort());
  npm('install', '--prefix', prefix, '--ignore-scripts', '--no-save', join(prefix, packed.filename));

  function cli(...args: string[]) {
    return JSON.parse(execFileSync(join(prefix, 'node_modules', '.bin', 'klipsy'), args, {
      cwd: prefix, encoding: 'utf8', env: { HOME: prefix, PATH: process.env.PATH },
    }));
  }
  assert.deepEqual(cli('--version'), { name: manifest.name, version: manifest.version });
  assert.match(cli('--help').credentials, /klipsy login/);
  assert.deepEqual(cli('auth', 'status'), { status: 'signed_out' });
});
