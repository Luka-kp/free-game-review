// The opening library: guides and variations built by scripts/openings.mjs,
// plus the openings people add themselves, which are kept with the settings.
import { Chess } from 'chess.js';
import { parseLines } from './pgn-lines.js';
import { load, save } from './storage';

export type Side = 'w' | 'b';
export type Level = 1 | 2 | 3;

export const LEVELS: Record<Level, { name: string; note: string }> = {
  1: { name: 'Beginner', note: 'up to about 1000' },
  2: { name: 'Intermediate', note: 'about 1000 to 1600' },
  3: { name: 'Advanced', note: '1600 and up' },
};

export interface Variation {
  id: string;
  /** Name without the opening's own name, e.g. "Max Lange Attack, Long Variation". */
  title: string;
  /** First part of the title; long openings are folded into these groups. */
  group: string;
  moves: string[]; // SAN
  comments: Record<number, string>; // after move n, from 1
  note?: string;
  by?: string;
  side?: Side;
  level: Level;
  /** Stockfish's score from White's view: centipawns, or "M3". */
  score?: number | string;
  /** What Stockfish expects after the last move. */
  next: string[];
  /** Written up for this app, with comments on the moves. */
  key: boolean;
  own?: boolean;
}

export interface Opening {
  id: string;
  name: string;
  aka: string[];
  side: Side;
  level: Level;
  gambit: boolean;
  popular: number;
  idea: string;
  plans: string[];
  watch?: string;
  board: string; // piece placement of a typical position
  key: Variation[];
  own: Variation[];
  lines: Variation[];
  /** Made by the user, not part of the app's library. */
  custom?: boolean;
}

/** An opening line the user added. `opening` is a name; it joins a built-in opening with the same name. */
export interface OwnLine {
  id: string;
  opening: string;
  title: string;
  side: Side;
  level: Level;
  note: string;
  moves: string[];
  comments: Record<number, string>;
}

interface RawGuide {
  id: string;
  name: string;
  aka?: string[];
  side: Side;
  level: Level;
  gambit?: boolean;
  popular: number;
  idea: string;
  plans: string[];
  watch?: string;
  match: string[];
  f?: string;
  key: number[];
  lines: number[];
}
interface RawLine {
  n: string;
  e?: string;
  m: string;
  g: number;
  v?: number | string;
  p?: string;
  t?: string;
  d?: string;
  s?: Side;
  a?: string;
  c?: Record<number, string>;
}

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

let raw: { guides: RawGuide[]; lines: RawLine[] } | null = null;
let loading: Promise<void> | null = null;
let built: Opening[] | null = null;

export function loadLibrary(): Promise<void> {
  loading ??= (async () => {
    const res = await fetch(`${import.meta.env.BASE_URL}openings.json`);
    if (!res.ok) throw new Error('The opening library is missing.');
    raw = await res.json();
  })().catch((e) => {
    loading = null; // try again next time
    throw e;
  });
  return loading;
}

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

const clamp = (n: number) => Math.max(1, Math.min(3, n)) as Level;
/** Short lines are easier than the opening itself, long ones harder. */
const lineLevel = (opening: Level, plies: number) =>
  clamp(opening + (plies > 12 ? 1 : 0) + (plies > 20 ? 1 : 0) - (plies <= 6 ? 1 : 0));

const under = (name: string, prefix: string) => name.startsWith(prefix) && !/^\p{L}/u.test(name.slice(prefix.length));

function toVariation(l: RawLine, g: RawGuide, key: boolean): Variation {
  let title = l.t;
  if (!title) {
    const prefix = g.match.filter((m) => under(l.n, m)).sort((a, b) => b.length - a.length)[0] ?? '';
    title = l.n.slice(prefix.length).replace(/^[\s:,]+/, '') || l.n;
  }
  const moves = l.m.split(' ');
  return {
    id: hash(l.m),
    title,
    group: title.split(', ')[0],
    moves,
    comments: l.c ?? {},
    note: l.d,
    by: l.a,
    side: l.s,
    level: key ? g.level : lineLevel(g.level, moves.length),
    score: l.v,
    next: l.p?.split(' ') ?? [],
    key,
  };
}

const ownVariation = (l: OwnLine): Variation => ({
  id: l.id,
  title: l.title,
  group: l.title,
  moves: l.moves,
  comments: l.comments,
  note: l.note || undefined,
  side: l.side,
  level: l.level,
  next: [],
  key: false,
  own: true,
});

/** Every opening, the user's own included. Call after loadLibrary(). */
export function openings(): Opening[] {
  if (built || !raw) return built ?? [];
  const { guides, lines } = raw;
  const list: Opening[] = guides.map((g) => ({
    id: g.id,
    name: g.name,
    aka: g.aka ?? [],
    side: g.side,
    level: g.level,
    gambit: !!g.gambit,
    popular: g.popular,
    idea: g.idea || `A rarely played opening. ${lines[g.lines[0] ?? g.key[0]].m.split(' ').length <= 2 ? 'It starts with' : 'It goes'} ${numbered(lines[g.lines[0] ?? g.key[0]].m.split(' '))}.`,
    plans: g.plans,
    watch: g.watch,
    board: g.f ?? START,
    key: g.key.map((i) => toVariation(lines[i], g, true)),
    own: [],
    lines: g.lines.map((i) => toVariation(lines[i], g, false)),
  }));
  for (const l of ownLines()) {
    let o = findByName(list, l.opening);
    if (!o) {
      o = {
        id: `own-${hash(normalize(l.opening))}`,
        name: l.opening,
        aka: [],
        side: l.side,
        level: l.level,
        gambit: /gambit/i.test(l.opening),
        popular: 100,
        idea: l.note,
        plans: [],
        board: placement(l.moves),
        key: [],
        own: [],
        lines: [],
        custom: true,
      };
      list.push(o);
    }
    o.own.push(ownVariation(l));
  }
  return (built = list);
}

export function findByName(list: Opening[], name: string): Opening | undefined {
  const n = normalize(name);
  return list.find((o) => [o.name, ...o.aka].some((x) => normalize(x) === n));
}

function placement(moves: string[]): string {
  const chess = new Chess();
  try {
    for (const m of moves) chess.move(m);
  } catch {
    // Show the part that works.
  }
  return chess.fen().split(' ')[0];
}

/** ["e4","e5","Nf3"] → "1.e4 e5 2.Nf3" */
export function numbered(moves: string[]): string {
  return moves.map((m, i) => (i % 2 ? m : `${i / 2 + 1}.${m}`)).join(' ');
}

// --- The user's own openings ----------------------------------------------------

const OWN_KEY = 'fgr:my-openings';

export const ownLines = () => load<OwnLine[]>(OWN_KEY, []);

function saveOwn(lines: OwnLine[]) {
  save(OWN_KEY, lines);
  built = null;
}

/** Adds a line, or replaces the one with the same id. */
export function saveOwnLine(line: OwnLine) {
  const rest = ownLines();
  const at = rest.findIndex((l) => l.id === line.id);
  saveOwn(at < 0 ? [...rest, line] : rest.map((l, i) => (i === at ? line : l)));
}

export function deleteOwnLine(id: string) {
  saveOwn(ownLines().filter((l) => l.id !== id));
}

export const newId = () => `own-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const tag = (name: string, value: string) => `[${name} "${value.replace(/[\\"]/g, '\\$&').replace(/\s+/g, ' ')}"]`;

/** Own lines as text to send to someone: PGN, so other chess programs can read it too. */
export function exportLines(lines: OwnLine[]): string {
  return lines
    .map((l) => {
      const moves = l.moves.map((m, i) => {
        const num = i % 2 === 0 ? `${i / 2 + 1}. ` : l.comments[i] ? `${(i + 1) / 2}... ` : '';
        const c = l.comments[i + 1];
        return `${num}${m}${c ? ` {${c.replace(/[{}]/g, '')}}` : ''}`;
      });
      return [
        tag('Opening', l.opening),
        tag('Variation', l.title),
        tag('Side', l.side === 'w' ? 'White' : 'Black'),
        tag('Level', String(l.level)),
        ...(l.note ? [tag('Note', l.note)] : []),
        '',
        `${moves.join(' ')} *`,
      ].join('\n');
    })
    .join('\n\n');
}

/** Reads shared lines (or any PGN). Throws with a message for the user when nothing usable is in it. */
export function readShared(text: string): OwnLine[] {
  const found = parseLines(text);
  if (!found.length) throw new Error('There are no moves in that text.');
  return found.map(({ headers: h, moves, comments }, i) => {
    const chess = new Chess();
    const sans = moves.map((m) => {
      try {
        return chess.move(m).san;
      } catch {
        throw new Error(`“${m}” isn’t a legal move${found.length > 1 ? ` in line ${i + 1}` : ''}. Check the text and try again.`);
      }
    });
    if (!sans.length) throw new Error('One of the openings has no moves.');
    return {
      id: newId(),
      opening: (h.Opening || h.Event || 'Imported opening').slice(0, 80),
      title: (h.Variation || 'Main line').slice(0, 120),
      side: /^b/i.test(h.Side ?? '') ? 'b' : 'w',
      level: clamp(Number(h.Level) || 2),
      note: (h.Note ?? '').slice(0, 600),
      moves: sans,
      comments,
    };
  });
}

// --- Progress --------------------------------------------------------------------

/** How often a line was played from memory, and how often without a mistake. */
export interface Progress {
  times: number;
  clean: number;
}
const DONE_KEY = 'fgr:openings-learnt';
export const progress = () => load<Record<string, Progress>>(DONE_KEY, {});

export function recordPractice(id: string, mistakes: number) {
  const all = progress();
  const p = all[id] ?? { times: 0, clean: 0 };
  save(DONE_KEY, { ...all, [id]: { times: p.times + 1, clean: p.clean + (mistakes ? 0 : 1) } });
}

// --- Search ------------------------------------------------------------------------

/** Lower case, no accents or punctuation: "Queen’s" and "Queens" are the same. */
export const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f'’.]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Edits needed to turn a into b, counting two swapped letters as one. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** "e4 c6" or "1.e4 e5 2.f4" → the moves in SAN; null when it isn't a move list. */
function asMoves(query: string): string[] | null {
  const tokens = query.replace(/\d+\.+/g, ' ').trim().split(/\s+/);
  const chess = new Chess();
  try {
    return tokens.map((t) => chess.move(t).san);
  } catch {
    return null;
  }
}

export interface SearchResult {
  openings: Opening[];
  variations: { opening: Opening; variation: Variation }[];
}

const MAX_VARIATIONS = 40;

export function search(list: Opening[], query: string): SearchResult {
  const all = [...list].sort((a, b) => b.popular - a.popular);
  const moves = asMoves(query);
  if (moves) {
    const start = moves.join(' ');
    const has = (v: Variation) => `${v.moves.join(' ')} `.startsWith(`${start} `);
    const hits = all.filter((o) => [...o.own, ...o.key, ...o.lines].some(has));
    // Openings that are about these moves come before ones that only pass through.
    const share = (o: Opening) => o.lines.filter(has).length / Math.max(1, o.lines.length);
    return { openings: hits.sort((a, b) => Math.round(share(b)) - Math.round(share(a)) || b.popular - a.popular), variations: [] };
  }

  const words = normalize(query).split(' ').filter(Boolean);
  if (!words.length) return { openings: all, variations: [] };
  const names = (o: Opening) => normalize([o.name, ...o.aka].join(' ')).split(' ');
  const exact = all.filter((o) => {
    const n = names(o);
    return words.every((w) => n.some((x) => x.startsWith(w)));
  });

  const variations: SearchResult['variations'] = [];
  const seen = new Set<string>();
  for (const o of [...all].sort((a, b) => a.lines.length - b.lines.length)) {
    const own = names(o);
    for (const v of [...o.own, ...o.key, ...o.lines]) {
      if (variations.length >= MAX_VARIATIONS) break;
      const t = normalize(v.title).split(' ');
      // Something in the variation's own name has to match, or the opening itself is the answer.
      if (seen.has(v.id) || !words.some((w) => t.some((x) => x.startsWith(w)) && !own.some((x) => x.startsWith(w)))) continue;
      if (!words.every((w) => t.some((x) => x.startsWith(w)) || own.some((x) => x.startsWith(w)))) continue;
      seen.add(v.id);
      variations.push({ opening: o, variation: v });
    }
  }
  if (exact.length || variations.length) return { openings: exact, variations };

  // Nothing found: forgive typos.
  const near = (w: string, x: string) => distance(w, x.slice(0, w.length + 1)) <= (w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0) || distance(w, x) <= (w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0);
  return { openings: all.filter((o) => words.every((w) => names(o).some((x) => near(w, x)))), variations: [] };
}

// --- From a reviewed game to its opening ----------------------------------------------

export interface GameOpening {
  opening: Opening;
  variation: Variation;
  /** How many moves (plies) of the variation the game followed. */
  followed: number;
}

const bare = (san: string) => san.replace(/[+#]/g, '');

function followed(v: Variation, game: string[]): number {
  let n = 0;
  while (n < v.moves.length && n < game.length && bare(v.moves[n]) === bare(game[n])) n++;
  return n;
}

/**
 * The variation a game went into. `name` is the opening the review found ("C44
 * Scotch Game: …"), which also works when the moves came in another order.
 */
export function findGameOpening(game: string[], name?: string): GameOpening | null {
  const list = openings();
  if (!raw) return null;

  let best: GameOpening | null = null;
  // Written-up lines win ties, then shorter ones, whose name fits the game more closely.
  const consider = (opening: Opening, variation: Variation) => {
    const n = followed(variation, game);
    const better =
      !best ||
      n > best.followed ||
      (n === best.followed &&
        (Number(variation.key) - Number(best.variation.key) || best.variation.moves.length - variation.moves.length) > 0);
    if (better) best = { opening, variation, followed: n };
  };

  const at = name ? raw.lines.findIndex((l) => l.e && `${l.e} ${l.n}` === name) : -1;
  const home = at >= 0 ? list[raw.lines[at].g] : undefined;
  if (home) {
    for (const v of [...home.key, ...home.lines]) consider(home, v);
    const named = home.lines.find((v) => v.id === hash(raw!.lines[at].m));
    // Reached by another move order: the line that has the name is the right one.
    if (named && best!.followed < Math.min(named.moves.length - 1, 4)) {
      best = { opening: home, variation: named, followed: followed(named, game) };
    }
  }
  for (const o of list) {
    for (const v of o.own) {
      const n = followed(v, game);
      if (n >= 4 && n >= (best?.followed ?? 0)) best = { opening: o, variation: v, followed: n };
    }
  }
  return best && best.followed > 0 ? best : null;
}
