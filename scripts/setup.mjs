// Runs after `npm install`: copies the Stockfish web engine into public/,
// builds the opening book and library (scripts/openings.mjs),
// and downloads the native engines the desktop and Android apps bundle.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchEngines } from './engines.mjs';
import { buildOpenings } from './openings.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');

// --- Engine -----------------------------------------------------------------
const engineSrc = join(root, 'node_modules', 'stockfish', 'bin');
const engineDst = join(pub, 'engine');
mkdirSync(engineDst, { recursive: true });
for (const ext of ['js', 'wasm']) {
  copyFileSync(join(engineSrc, `stockfish-19-lite-single.${ext}`), join(engineDst, `stockfish.${ext}`));
}
console.log('engine: copied Stockfish 19 (lite, single-threaded) to public/engine');

// --- Openings ----------------------------------------------------------------
buildOpenings();

// --- Native engines for the app ---------------------------------------------
await fetchEngines(root);

if (!existsSync(join(engineDst, 'stockfish.wasm'))) process.exit(1);
