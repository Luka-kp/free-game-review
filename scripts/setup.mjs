// Runs after `npm install`: copies the Stockfish web engine into public/,
// builds the opening book (public/book.json) from the lichess opening list,
// and downloads the native engines the desktop and Android apps bundle.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { fetchEngines } from './engines.mjs';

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

// --- Opening book -----------------------------------------------------------
// Every position reached along any named opening line counts as "book".
// Positions are keyed by the first four FEN fields (no move counters).
const openingsDir = join(root, 'data', 'openings');
const book = {};
for (const file of readdirSync(openingsDir).filter((f) => f.endsWith('.tsv')).sort()) {
  const lines = readFileSync(join(openingsDir, file), 'utf8').split('\n').slice(1);
  for (const line of lines) {
    const [eco, name, pgn] = line.split('\t');
    if (!pgn) continue;
    const chess = new Chess();
    const sans = pgn.replace(/\d+\.(\.\.)?/g, ' ').trim().split(/\s+/);
    for (let i = 0; i < sans.length; i++) {
      chess.move(sans[i]);
      const key = chess.fen().split(' ').slice(0, 4).join(' ');
      if (i === sans.length - 1) book[key] = `${eco} ${name}`;
      else if (!(key in book)) book[key] = '';
    }
  }
}
writeFileSync(join(pub, 'book.json'), JSON.stringify(book));
console.log(`book: ${Object.keys(book).length} positions written to public/book.json`);

// --- Native engines for the app ---------------------------------------------
await fetchEngines(root);

if (!existsSync(join(engineDst, 'stockfish.wasm'))) process.exit(1);
