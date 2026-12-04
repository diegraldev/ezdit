#!/usr/bin/env node
// Bundle-size budget guard. Reads the Vite output in dist/, prints a gzip size table and fails
// when the entry (main) chunk or the total JavaScript payload grows past its budget.
//
// Usage: node .github/scripts/check-bundle-size.mjs [distDir]
// Budgets can be overridden with MAIN_CHUNK_BUDGET_KB / TOTAL_JS_BUDGET_KB.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const distDir = process.argv[2] ?? 'dist';
const MAIN_BUDGET_KB = Number(process.env.MAIN_CHUNK_BUDGET_KB ?? 180);
// 850 KiB: includes the lazy MediaPipe matte runtime/worker, the lazy Whisper worker and the on-demand model status/cache code.
const TOTAL_JS_BUDGET_KB = Number(process.env.TOTAL_JS_BUDGET_KB ?? 850);

const KiB = 1024;
const kb = (bytes) => (bytes / KiB).toFixed(2);

const walk = async (dir) => {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else files.push(full);
  }
  return files;
};

const files = await walk(distDir);

const rows = [];
for (const file of files) {
  if (/\.(map|png|jpg|jpeg|gif|webp|woff2?|ttf|otf)$/i.test(file)) continue;
  const raw = await readFile(file);
  const gzip = gzipSync(raw).length;
  rows.push({ file: path.relative(distDir, file), raw: raw.length, gzip });
}

rows.sort((a, b) => b.gzip - a.gzip);

const indexHtml = rows.find((row) => row.file === 'index.html');
const html = indexHtml ? await readFile(path.join(distDir, indexHtml.file), 'utf8') : '';
const entryMatch = html.match(/<script[^>]+src="[^"]*?(assets\/[^"]+\.js)"[^>]*>/);
const entryFile = entryMatch?.[1];

const jsRows = rows.filter((row) => row.file.endsWith('.js'));
const totalJs = jsRows.reduce((sum, row) => sum + row.gzip, 0);
const entryRow = jsRows.find((row) => row.file === entryFile);

const failures = [];

console.log('Bundle size (gzip):');
console.log('  file'.padEnd(52) + 'raw (KiB)'.padStart(12) + 'gzip (KiB)'.padStart(13));
for (const row of rows) {
  const marker = row.file === entryFile ? ' <- entry' : '';
  console.log(
    `  ${row.file.padEnd(50)}${kb(row.raw).padStart(12)}${kb(row.gzip).padStart(13)}${marker}`,
  );
}
console.log(`  ${'total JavaScript'.padEnd(50)}${' '.padStart(12)}${kb(totalJs).padStart(13)}`);

if (!entryRow) {
  failures.push(`Could not resolve the entry chunk from ${distDir}/index.html`);
} else {
  const entryKb = entryRow.gzip / KiB;
  console.log(
    `\nEntry chunk budget: ${kb(entryRow.gzip)} KiB gzip / ${MAIN_BUDGET_KB} KiB` +
      (entryKb > MAIN_BUDGET_KB ? '  OVER BUDGET' : '  ok'),
  );
  if (entryKb > MAIN_BUDGET_KB) {
    failures.push(
      `Entry chunk ${entryRow.file} is ${kb(entryRow.gzip)} KiB gzip, over the ${MAIN_BUDGET_KB} KiB budget`,
    );
  }
}

const totalKb = totalJs / KiB;
console.log(
  `Total JS budget:   ${totalKb.toFixed(2)} KiB gzip / ${TOTAL_JS_BUDGET_KB} KiB` +
    (totalKb > TOTAL_JS_BUDGET_KB ? '  OVER BUDGET' : '  ok'),
);
if (totalKb > TOTAL_JS_BUDGET_KB) {
  failures.push(
    `Total JavaScript is ${totalKb.toFixed(2)} KiB gzip, over the ${TOTAL_JS_BUDGET_KB} KiB budget`,
  );
}

if (failures.length > 0) {
  console.error('\nBundle size check failed:');
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error(
    '\nTrim the bundle, lazy-load the new code, or raise the budget in .github/scripts/check-bundle-size.mjs.',
  );
  process.exit(1);
}

console.log('\nBundle size check passed.');
