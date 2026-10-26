// Fails when the popup's initial load (entry script, preloaded chunks and CSS)
// exceeds the gzipped budget. Lazily imported chunks are reported, not counted.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const BUDGET_KB = 400;
const outDir = process.argv[2] ?? '.output/chrome-mv3';
const html = readFileSync(join(outDir, 'popup.html'), 'utf8');
const assets = [...html.matchAll(/(?:src|href)="\/([^"]+\.(?:js|css))"/g)].map((m) => m[1]);

const gz = (file) => gzipSync(readFileSync(join(outDir, file))).length;
let total = 0;
for (const file of assets) {
  const size = gz(file);
  total += size;
  console.log(`${(size / 1024).toFixed(1).padStart(8)} KB  ${file}`);
}
const lazy = readdirSync(join(outDir, 'chunks')).filter((f) => !assets.includes(`chunks/${f}`));
console.log(`\nInitial popup load: ${(total / 1024).toFixed(1)} KB gzipped (budget ${BUDGET_KB} KB)`);
console.log(`Other chunks (lazy or other pages): ${lazy.join(', ')}`);
if (total / 1024 > BUDGET_KB) {
  console.error(`Popup bundle exceeds the ${BUDGET_KB} KB budget`);
  process.exit(1);
}
