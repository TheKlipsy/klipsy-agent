import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

// Gemini and single-file installs need the recipes inline; other clients load them on demand.
const base = 'skills/klipsy';
const references = new Map<string, string>();
const router = readFileSync(`${base}/SKILL.md`, 'utf8')
  .replace('# Klipsy\n', '# Klipsy\n\n<!-- Generated from skills/klipsy by npm run build:skill. -->\n')
  .replace(/\(references\/([a-z-]+)\.md\)/g, (_, slug: string) => {
    const file = `${slug}.md`;
    const text = readFileSync(`${base}/references/${file}`, 'utf8').trimEnd();
    assert.equal(text.split('\n')[0]?.toLowerCase().replace(/^## /, '').replaceAll(' ', '-'), slug);
    references.set(file, text);
    return `(#${slug})`;
  });
assert.deepEqual([...references.keys()].sort(), readdirSync(`${base}/references`).filter(f => f.endsWith('.md')).sort());
const bundle = [router.trimEnd(), ...references.values()].join('\n\n')
  .replaceAll('node scripts/klipsy.ts', `node ${base}/scripts/klipsy.ts`) + '\n';

if (process.argv.includes('--write')) {
  writeFileSync('SKILL.md', bundle);
} else {
  assert(readFileSync('SKILL.md', 'utf8') === bundle, 'Root skill is stale: run npm run build:skill');
}
