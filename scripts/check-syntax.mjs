// Parses every extension script as an ES module (node --check) and fails on the first error.
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = join(import.meta.dirname, '..', 'extension');

function* jsFiles(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* jsFiles(path);
    else if (name.endsWith('.js')) yield path;
  }
}

let failed = 0;
for (const file of jsFiles(root)) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (r.status !== 0) {
    failed++;
    console.error(`✗ ${relative(root, file)}\n${r.stderr}`);
  }
}
if (failed) {
  console.error(`${failed} file(s) failed to parse`);
  process.exit(1);
}
console.log('All extension scripts parse.');
