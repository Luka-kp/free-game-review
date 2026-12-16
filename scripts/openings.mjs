// Builds the two files the app reads about openings:
//   public/book.json      every position on a named opening line (for the Book label)
//   public/openings.json  the opening library: guides, variations, Stockfish's verdicts
// from the lichess opening list (data/openings), the guides written for this app
// (data/library) and openings people contributed (data/community/*.pgn).
// Runs before `npm run dev` and `npm run build`, and from setup.mjs.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Chess } from 'chess.js';
import { parseLines, parseMoves } from '../src/lib/pgn-lines.js';
import black from '../data/library/black.mjs';
import white from '../data/library/white.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** A position without its move counters. */
export const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');

const slug = (s) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ'’.]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** Does a lichess opening name belong under this prefix? ("King's Gambit" covers "King's Gambit Accepted: …") */
const under = (name, prefix) => name.startsWith(prefix) && !/^\p{L}/u.test(name.slice(prefix.length));

/** Every variation with its moves replayed: [{ name, eco, moves, positions, … }]. */
export function readLines() {
  const lines = [];
  const add = (line, where) => {
    const chess = new Chess();
    const positions = [];
    const sans = [];
    for (const san of line.moves) {
      try {
        sans.push(chess.move(san).san);
      } catch {
        throw new Error(`${where}: "${san}" is not a legal move after "${sans.join(' ')}"`);
      }
      positions.push(epd(chess.fen()));
    }
    const full = { ...line, moves: sans, positions, fen: chess.fen() };
    lines.push(full);
    return full;
  };

  const dir = join(root, 'data', 'openings');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.tsv')).sort()) {
    for (const row of readFileSync(join(dir, file), 'utf8').split('\n').slice(1)) {
      const [eco, name, pgn] = row.split('\t');
      if (pgn) add({ eco, name, moves: parseMoves(pgn).moves, book: true }, `${file}, ${name}`);
    }
  }

  const guides = [...white, ...black].map((g) => ({ ...g, key: [] }));
  for (const g of guides) {
    for (const l of g.lines ?? []) {
      const { moves, comments } = parseMoves(l.moves);
      g.key.push(add({ name: `${g.name}: ${l.name}`, title: l.name, note: l.note, side: l.side, comments, moves }, g.name));
    }
  }

  const community = join(root, 'data', 'community');
  const files = existsSync(community) ? readdirSync(community).filter((f) => f.endsWith('.pgn')).sort() : [];
  for (const file of files) {
    for (const { headers: h, moves, comments } of parseLines(readFileSync(join(community, file), 'utf8'))) {
      if (!h.Opening || !moves.length) throw new Error(`${file}: every line needs an [Opening "…"] tag and moves`);
      let g = guides.find((x) => [x.name, ...(x.aka ?? [])].some((n) => slug(n) === slug(h.Opening)));
      if (!g) {
        g = {
          id: slug(h.Opening),
          name: h.Opening,
          match: [],
          side: /^b/i.test(h.Side ?? '') ? 'b' : 'w',
          level: Math.min(3, Math.max(1, Number(h.Level) || 2)),
          popular: 41,
          idea: h.Idea ?? h.Note ?? '',
          plans: [],
          key: [],
        };
        guides.push(g);
      }
      const title = h.Variation || 'Main line';
      const side = /^b/i.test(h.Side ?? '') ? 'b' : /^w/i.test(h.Side ?? '') ? 'w' : undefined;
      g.key.push(add({ name: `${g.name}: ${title}`, title, note: h.Note, by: h.Author, side, comments, moves }, file));
    }
  }
  return { lines, guides };
}

function build() {
  const { lines, guides } = readLines();

  // --- Book: every position along a named line; '' when the position itself has no name.
  const book = {};
  for (const l of lines) {
    if (!l.book) continue;
    l.positions.forEach((p, i) => {
      if (i === l.positions.length - 1) book[p] = `${l.eco} ${l.name}`;
      else if (!(p in book)) book[p] = '';
    });
  }
  writeFileSync(join(root, 'public', 'book.json'), JSON.stringify(book));

  // --- Library
  // Families nobody has written about yet still get a page, so every variation is findable.
  const covered = (name) => guides.some((g) => g.match.some((m) => under(name, m)));
  const rest = new Map();
  for (const l of lines) {
    if (!l.book || covered(l.name)) continue;
    const family = l.name.split(/[:,]/)[0];
    rest.set(family, l.moves.length % 2 ? 'w' : 'b');
  }
  for (const [family, side] of rest) {
    guides.push({ id: slug(family), name: family, match: [family], side, level: 2, popular: 1, idea: '', plans: [], key: [] });
  }

  const evalsFile = join(root, 'data', 'opening-evals.json');
  const evals = existsSync(evalsFile) ? JSON.parse(readFileSync(evalsFile, 'utf8')) : {};
  const index = new Map(lines.map((l, i) => [l, i]));
  const specific = new Array(lines.length).fill(-1); // length of the best matching prefix
  const home = new Array(lines.length).fill(-1); // the most specific guide for a line
  const outGuides = guides.map((g, gi) => {
    const own = [];
    for (const [i, l] of lines.entries()) {
      if (!l.book) continue;
      const len = Math.max(-1, ...g.match.filter((m) => under(l.name, m)).map((m) => m.length));
      if (len < 0) continue;
      own.push(i);
      if (len > specific[i]) {
        specific[i] = len;
        home[i] = gi;
      }
    }
    const key = g.key.map((l) => index.get(l));
    key.forEach((i) => (home[i] = gi));
    // The picture for this opening: its shortest line that bears the opening's own name.
    const plain = own.filter((i) => g.match.includes(lines[i].name));
    const shown = (plain.length ? plain : own.length ? own : key)
      .map((i) => lines[i])
      .sort((a, b) => a.moves.length - b.moves.length)[0];
    return {
      id: g.id,
      name: g.name,
      aka: g.aka,
      side: g.side,
      level: g.level,
      gambit: g.gambit,
      popular: g.popular,
      idea: g.idea,
      plans: g.plans,
      watch: g.watch,
      match: g.match,
      f: shown?.fen.split(' ')[0],
      key,
      lines: own,
    };
  });
  const missing = lines.filter((l) => !(epd(l.fen) in evals)).length;
  const outLines = lines.map((l, i) => {
    const [score, next] = evals[epd(l.fen)] ?? [];
    return {
      n: l.name,
      e: l.eco,
      m: l.moves.join(' '),
      g: home[i],
      v: score,
      p: next || undefined,
      t: l.title,
      d: l.note,
      s: l.side,
      a: l.by,
      c: l.comments && Object.keys(l.comments).length ? l.comments : undefined,
    };
  });
  writeFileSync(join(root, 'public', 'openings.json'), JSON.stringify({ guides: outGuides, lines: outLines }));
  console.log(
    `openings: ${outGuides.length} openings, ${lines.length} variations, ${Object.keys(book).length} book positions` +
      (missing ? ` (${missing} not evaluated yet: node scripts/opening-evals.mjs)` : ''),
  );
}

export { build as buildOpenings };
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) build();
