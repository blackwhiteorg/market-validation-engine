#!/usr/bin/env node
// Replace an original patch's trailing IMPLEMENTATION-STATUS.md hunk with the
// rebased hunk so stacked patches (#578 -> #581 -> #584) apply cleanly.
import { readFileSync, writeFileSync } from 'node:fs';

const [originalPath, statusHunkPath, outputPath] = process.argv.slice(2);
if (!originalPath || !statusHunkPath || !outputPath) {
  console.error('usage: node rebase-stacked-patch.mjs <original.patch> <status-hunk.patch> <output.patch>');
  process.exit(2);
}
const marker = '--- a/website-builder/IMPLEMENTATION-STATUS.md';
const original = readFileSync(originalPath, 'utf8');
const statusHunk = readFileSync(statusHunkPath, 'utf8');
const index = original.indexOf(marker);
if (index < 0) {
  console.error('original patch has no IMPLEMENTATION-STATUS.md hunk');
  process.exit(1);
}
if (!statusHunk.includes('@@ -187,3 +187,10 @@')) {
  console.error('status hunk is not the rebased #581 hunk');
  process.exit(1);
}
const output = original.slice(0, index) + statusHunk;
writeFileSync(outputPath, output);
console.log(JSON.stringify({ ok: true, output: outputPath, bytes: Buffer.byteLength(output) }));
