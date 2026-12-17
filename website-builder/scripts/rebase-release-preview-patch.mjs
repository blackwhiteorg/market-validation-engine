#!/usr/bin/env node
// Replace Patch #586's IMPLEMENTATION-STATUS.md hunk with the hunk rebased
// against clean HEAD so #574 -> #586 applies without failed hunks.
import { readFileSync, writeFileSync } from 'node:fs';

const [originalPath, statusHunkPath, outputPath] = process.argv.slice(2);
if (!originalPath || !statusHunkPath || !outputPath) {
  console.error('usage: node rebase-release-preview-patch.mjs <original.patch> <status-hunk.patch> <output.patch>');
  process.exit(2);
}
const marker = '--- a/website-builder/IMPLEMENTATION-STATUS.md';
const nextFile = '--- /dev/null\n';
const original = readFileSync(originalPath, 'utf8');
const statusHunk = readFileSync(statusHunkPath, 'utf8');
const start = original.indexOf(marker);
if (start < 0) {
  console.error('original patch has no IMPLEMENTATION-STATUS.md hunk');
  process.exit(1);
}
const end = original.indexOf(nextFile, start + marker.length);
if (end < 0) {
  console.error('cannot find content after IMPLEMENTATION-STATUS.md hunk');
  process.exit(1);
}
if (!statusHunk.includes('@@ -180,3 +180,11 @@')) {
  console.error('status hunk is not the rebased #586 hunk');
  process.exit(1);
}
const output = original.slice(0, start) + statusHunk + original.slice(end);
writeFileSync(outputPath, output);
console.log(JSON.stringify({ ok: true, output: outputPath, bytes: Buffer.byteLength(output) }));
