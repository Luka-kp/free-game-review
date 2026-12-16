// Asks the bundled Stockfish what it thinks of the final position of every
// variation, and stores score + likely next moves in data/opening-evals.json,
// which scripts/openings.mjs puts in the app. Only new variations are searched.
//   node scripts/opening-evals.mjs
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { buildOpenings, epd, readLines } from './openings.mjs';

const DEPTH = 20;
const NEXT_PLIES = 4;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'data', 'opening-evals.json');
const exe = join(root, 'src-tauri', 'binaries', 'stockfish-x86_64-pc-windows-msvc.exe');

const old = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const fens = new Map(readLines().lines.map((l) => [epd(l.fen), l.fen]));
const evals = Object.fromEntries(Object.entries(old).filter(([k]) => fens.has(k)));
const todo = [...fens].filter(([k]) => !(k in evals));
console.log(`${todo.length} positions to search`);

function engine() {
  const p = spawn(exe);
  let buf = '';
  let onLine = () => {};
  p.stdout.on('data', (d) => {
    buf += d;
    const parts = buf.split('\n');
    buf = parts.pop();
    for (const s of parts) onLine(s.trim());
  });
  p.stdin.write('uci\nsetoption name Hash value 64\n');
  return {
    search: (fen) =>
      new Promise((resolve) => {
        let last = null;
        onLine = (s) => {
          const m = / score (cp|mate) (-?\d+) .* pv (.+)$/.exec(s);
          if (m && !s.includes('bound')) last = m;
          if (s.startsWith('bestmove')) resolve(last);
        };
        p.stdin.write(`position fen ${fen}\ngo depth ${DEPTH}\n`);
      }),
    quit: () => p.stdin.end('quit\n'),
  };
}

let done = 0;
async function worker() {
  const e = engine();
  for (let job = todo.pop(); job; job = todo.pop()) {
    const [key, fen] = job;
    const chess = new Chess(fen);
    if (chess.isCheckmate()) evals[key] = ['M0', ''];
    else {
      const [, kind, value, pv] = await e.search(fen);
      const white = Number(value) * (chess.turn() === 'w' ? 1 : -1);
      const next = pv
        .split(' ')
        .slice(0, NEXT_PLIES)
        .map((u) => chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san);
      evals[key] = [kind === 'mate' ? `M${white}` : white, next.join(' ')];
    }
    if (++done % 250 === 0) console.log(`${done} done`);
  }
  e.quit();
}
await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 4) }, worker));

const sorted = Object.keys(evals).sort();
writeFileSync(file, `{\n${sorted.map((k) => `${JSON.stringify(k)}:${JSON.stringify(evals[k])}`).join(',\n')}\n}\n`);
buildOpenings();
