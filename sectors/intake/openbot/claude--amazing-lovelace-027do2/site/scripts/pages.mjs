// Copies the built site into docs/ at the top of the repository. GitHub Pages serves the main branch as it is,
// and the top-level index.html forwards visitors to docs/.
import { cpSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const docs = fileURLToPath(new URL('../../docs', import.meta.url));
rmSync(docs, { recursive: true, force: true });
cpSync(dist, docs, { recursive: true });
// No Jekyll: Pages serves the files exactly as built.
writeFileSync(`${docs}/.nojekyll`, '');
console.log(`Copied the built site to ${docs}`);
