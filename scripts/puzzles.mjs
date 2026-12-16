// Picks the puzzles that ship with the app (public/puzzles/1.json … 6.json) out
// of the lichess puzzle database. The result is committed, so this only needs
// running to refresh or resize the set:
//   download https://database.lichess.org/lichess_db_puzzle.csv.zst (about 300 MB, CC0)
//   node scripts/puzzles.mjs path/to/lichess_db_puzzle.csv.zst
// Needs Node 22.15+ (zstd).
import { closeSync, mkdirSync, openSync, readSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';

const PER_LEVEL = 5000;

/** Rating band and how many moves the solver has to find; see src/lib/puzzles.ts for the names. */
const LEVELS = [
  { from: 0, to: 800, min: 1, max: 2 },
  { from: 800, to: 1200, min: 1, max: 3 },
  { from: 1200, to: 1600, min: 2, max: 4 },
  { from: 1600, to: 2000, min: 2, max: 5 },
  { from: 2000, to: 2400, min: 3, max: 7 },
  { from: 2400, to: 9999, min: 4, max: 12 },
];

// The share of a level each kind of puzzle may take, so it isn't mostly mates.
// A puzzle counts as the first kind it matches.
const KINDS = [
  { name: 'mate', test: (t) => t.has('mate'), share: 0.34 },
  { name: 'fork', test: (t) => t.has('fork'), share: 0.22 },
  { name: 'pin', test: (t) => t.has('pin') || t.has('skewer') || t.has('xRayAttack'), share: 0.14 },
  {
    name: 'discovered',
    test: (t) => t.has('discoveredAttack') || t.has('doubleCheck') || t.has('deflection') || t.has('attraction'),
    share: 0.12,
  },
  { name: 'other', test: () => true, share: 0.18 },
];

// Themes the app explains or filters by; the rest (opening, short, crushing…) are dropped.
const THEMES = [
  'mateIn1', 'mateIn2', 'mateIn3', 'mateIn4', 'mateIn5', 'mate', 'backRankMate', 'smotheredMate', 'fork', 'pin',
  'skewer', 'discoveredAttack', 'doubleCheck', 'hangingPiece', 'trappedPiece', 'sacrifice', 'deflection', 'attraction',
  'capturingDefender', 'interference', 'intermezzo', 'xRayAttack', 'clearance', 'quietMove', 'defensiveMove', 'zugzwang',
  'promotion', 'advancedPawn', 'exposedKing', 'kingsideAttack', 'queensideAttack', 'attackingF2F7', 'endgame',
];

const input = process.argv[2];
if (!input) {
  console.error('Usage: node scripts/puzzles.mjs path/to/lichess_db_puzzle.csv.zst');
  process.exit(1);
}

// Seeded, so the same database gives the same puzzles.
let seed = 20261216;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const shuffle = (a) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** The file's lines. It is written by pzstd: many compressed frames, each after
 *  a 12-byte skippable frame that holds its size, which Node's stream can't read. */
function* rows(path) {
  const file = openSync(path, 'r');
  const header = Buffer.alloc(12);
  let rest = Buffer.alloc(0);
  while (readSync(file, header) === 12) {
    if (header.readUInt32LE(0) !== 0x184d2a50) throw new Error('Not the pzstd format this script expects.');
    const frame = Buffer.alloc(header.readUInt32LE(8));
    readSync(file, frame);
    const data = Buffer.concat([rest, zstdDecompressSync(frame)]);
    const end = data.lastIndexOf(10) + 1;
    rest = data.subarray(end);
    yield* data.toString('utf8', 0, end - 1).split('\n');
  }
  if (rest.length) yield rest.toString('utf8');
  closeSync(file);
}

const buckets = LEVELS.map(() => KINDS.map((k) => ({ seen: 0, want: Math.round(k.share * PER_LEVEL), picks: [] })));
let total = 0;
for (const row of rows(input)) {
  const [id, fen, moves, ratingText, deviation, popularity, plays, themeText] = row.split(',');
  const rating = Number(ratingText);
  if (!rating) continue; // header
  total++;
  if (Number(deviation) > 90 || Number(popularity) < 85 || Number(plays) < 300) continue;
  const ucis = moves.split(' ');
  const solver = ucis.filter((_, i) => i % 2 === 1);
  if (solver.some((m) => m.length === 5 && m[4] !== 'q')) continue; // the board always promotes to a queen
  const level = LEVELS.findIndex((l) => rating >= l.from && rating < l.to);
  if (solver.length < LEVELS[level].min || solver.length > LEVELS[level].max) continue;

  const themes = new Set(themeText.split(' '));
  const bucket = buckets[level][KINDS.findIndex((k) => k.test(themes))];
  const keep = THEMES.filter((t) => themes.has(t) && !(t === 'mate' && [...themes].some((x) => x.startsWith('mateIn'))));
  const pick = [id, fen, moves, rating, keep.map((t) => THEMES.indexOf(t)).join(',')].join('|');
  // Reservoir sampling: every eligible puzzle is equally likely to be kept.
  bucket.seen++;
  if (bucket.picks.length < bucket.want) bucket.picks.push(pick);
  else {
    const j = Math.floor(random() * bucket.seen);
    if (j < bucket.want) bucket.picks[j] = pick;
  }
}

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'puzzles');
mkdirSync(out, { recursive: true });
buckets.forEach((kinds, i) => {
  const picks = shuffle(kinds.flatMap((k) => k.picks));
  writeFileSync(join(out, `${i + 1}.json`), JSON.stringify({ themes: THEMES, puzzles: picks }));
  console.log(`level ${i + 1}: ${picks.length} puzzles (${kinds.map((k, j) => `${KINDS[j].name} ${k.picks.length}/${k.seen}`).join(', ')})`);
});
console.log(`chosen from ${total} puzzles`);
