// Builds the static GitHub Pages site into docs/ (or the folder given as argv[2]).
// Copies the UI from public/, the browser data source from site/ and the shared search
// modules from src/. docs/data/ (the price dumps from dump-prices.mjs) is left alone.
//
//   node scripts/build-site.mjs [outDir]

import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] ?? path.join(root, 'docs'));

// Browser-safe modules (no Node imports) used by site/staticApi.js.
const LIB = ['searchCore.js', 'filterBuilder.js', 'skuParser.js', 'odataEval.js'];

await mkdir(path.join(out, 'lib'), { recursive: true });
await mkdir(path.join(out, 'data', 'regions'), { recursive: true });

for (const f of ['app.js', 'styles.css']) await copyFile(path.join(root, 'public', f), path.join(out, f));
await copyFile(path.join(root, 'site', 'staticApi.js'), path.join(out, 'staticApi.js'));
for (const f of LIB) await copyFile(path.join(root, 'src', f), path.join(out, 'lib', f));

const html = (await readFile(path.join(root, 'public', 'index.html'), 'utf8')).replace('<html lang="en">', '<html lang="en" data-mode="static">');
if (!html.includes('data-mode="static"')) throw new Error('Could not mark index.html as static');
await writeFile(path.join(out, 'index.html'), html);

// Serve files as-is (no Jekyll processing).
await writeFile(path.join(out, '.nojekyll'), '');

console.log(`Static site built in ${path.relative(root, out) || '.'}`);
