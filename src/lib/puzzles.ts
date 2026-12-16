// Puzzles: the sets picked by scripts/puzzles.mjs, what the user has solved,
// and the three daily ones (the same for everyone on the same date).
import { load, save } from './storage';

export type PuzzleLevel = 1 | 2 | 3 | 4 | 5 | 6;

export const PUZZLE_LEVELS: Record<PuzzleLevel, { name: string; rating: string; note: string }> = {
  1: { name: 'Beginner', rating: 'under 800', note: 'Mate in one, simple forks and free pieces' },
  2: { name: 'Easy', rating: '800–1200', note: 'Mate in two, pins, skewers and forks' },
  3: { name: 'Medium', rating: '1200–1600', note: 'Two to four moves, with a sacrifice now and then' },
  4: { name: 'Hard', rating: '1600–2000', note: 'Longer tactics with quiet moves' },
  5: { name: 'Expert', rating: '2000–2400', note: 'See at least three moves ahead' },
  6: { name: 'Master', rating: '2400 and up', note: 'Four moves ahead or more' },
};
export const LEVEL_IDS = [1, 2, 3, 4, 5, 6] as PuzzleLevel[];

export type Kind = 'all' | 'mate' | 'fork' | 'pin' | 'discovered' | 'sacrifice' | 'endgame';
export const KINDS: Record<Kind, { name: string; themes: string[] }> = {
  all: { name: 'Mixed', themes: [] },
  mate: { name: 'Checkmates', themes: ['mate', 'mateIn1', 'mateIn2', 'mateIn3', 'mateIn4', 'mateIn5'] },
  fork: { name: 'Forks', themes: ['fork'] },
  pin: { name: 'Pins and skewers', themes: ['pin', 'skewer', 'xRayAttack'] },
  discovered: { name: 'Discovered attacks', themes: ['discoveredAttack', 'doubleCheck'] },
  sacrifice: { name: 'Sacrifices', themes: ['sacrifice'] },
  endgame: { name: 'Endgames', themes: ['endgame'] },
};

/** Shown once a puzzle is solved. Ordered: the first two that apply are used. */
const EXPLAIN: Record<string, [name: string, text: string]> = {
  smotheredMate: ['Smothered mate', 'A knight mates a king that is boxed in by its own pieces.'],
  backRankMate: ['Back-rank mate', 'The king is trapped on its first rank behind its own pawns.'],
  mateIn1: ['Mate in 1', 'One move ends the game. Look at every check first.'],
  mateIn2: ['Mate in 2', 'Every reply still runs into checkmate.'],
  mateIn3: ['Mate in 3', 'A forced sequence: checks and threats leave no time to escape.'],
  mateIn4: ['Mate in 4', 'A long forced sequence to checkmate.'],
  mateIn5: ['Mate in 5 or more', 'A very long forced sequence to checkmate.'],
  mate: ['Checkmate', 'The attack ends in checkmate.'],
  doubleCheck: ['Double check', 'Two pieces give check at once, so the king has to move.'],
  discoveredAttack: ['Discovered attack', 'One piece moves away and opens an attack by another.'],
  fork: ['Fork', 'One piece attacks two or more targets at the same time.'],
  skewer: ['Skewer', 'A valuable piece has to move and leaves the one behind it.'],
  pin: ['Pin', 'A piece can’t move without exposing something more valuable.'],
  trappedPiece: ['Trapped piece', 'A piece is attacked and has no safe square.'],
  hangingPiece: ['Free piece', 'Something was undefended, or not defended enough.'],
  deflection: ['Deflection', 'Force a defender away from the thing it guards.'],
  attraction: ['Attraction', 'Lure a piece, often the king, to a bad square.'],
  capturingDefender: ['Remove the defender', 'Take the piece that holds everything together.'],
  intermezzo: ['In-between move', 'Play something stronger before the move everyone expects.'],
  interference: ['Interference', 'Block the line between a piece and what it defends.'],
  xRayAttack: ['X-ray', 'A piece works through another one on the same line.'],
  clearance: ['Clearance', 'Move a piece away to free its square or line.'],
  zugzwang: ['Zugzwang', 'Every legal move makes the position worse.'],
  quietMove: ['Quiet move', 'No check and no capture, but a threat that can’t be stopped.'],
  defensiveMove: ['Precise defence', 'One exact move keeps the position together.'],
  sacrifice: ['Sacrifice', 'Give up material for something bigger.'],
  promotion: ['Promotion', 'A pawn becomes a queen, or threatens to.'],
  advancedPawn: ['Advanced pawn', 'A far-advanced pawn is the strongest piece here.'],
  exposedKing: ['Exposed king', 'With few defenders around, the king is the target.'],
  attackingF2F7: ['Attack on f2 or f7', 'The weakest square near an uncastled king.'],
  kingsideAttack: ['Kingside attack', 'Pieces gather around the castled king.'],
  queensideAttack: ['Queenside attack', 'Pieces gather around a king on the queenside.'],
};

export function explainThemes(themes: string[]): [string, string][] {
  return Object.keys(EXPLAIN)
    .filter((t) => themes.includes(t))
    .slice(0, 2)
    .map((t) => EXPLAIN[t]);
}

export interface Puzzle {
  id: string;
  level: PuzzleLevel;
  fen: string;
  /** UCI moves: the opponent's first, then the solver's and the replies in turn. */
  moves: string[];
  rating: number;
  themes: string[];
}

const sets = new Map<PuzzleLevel, Promise<Puzzle[]>>();

export function loadPuzzles(level: PuzzleLevel): Promise<Puzzle[]> {
  let set = sets.get(level);
  if (!set) {
    set = (async () => {
      const res = await fetch(`${import.meta.env.BASE_URL}puzzles/${level}.json`);
      if (!res.ok) throw new Error('These puzzles couldn’t be loaded.');
      const file = (await res.json()) as { themes: string[]; puzzles: string[] };
      return file.puzzles.map((row) => {
        const [id, fen, moves, rating, themes] = row.split('|');
        return {
          id,
          level,
          fen,
          moves: moves.split(' '),
          rating: Number(rating),
          themes: themes ? themes.split(',').map((i) => file.themes[Number(i)]) : [],
        };
      });
    })();
    set.catch(() => sets.delete(level)); // try again next time
    sets.set(level, set);
  }
  return set;
}

// --- What the user has done ----------------------------------------------------------

interface Saved {
  level: PuzzleLevel;
  kind: Kind;
  /** Puzzles already shown, per level, so none comes back until all have been. */
  seen: Partial<Record<PuzzleLevel, string[]>>;
  /** Solved without help, and all that were finished, per level. */
  solved: Partial<Record<PuzzleLevel, number>>;
  played: Partial<Record<PuzzleLevel, number>>;
  /** Puzzles solved per day ("2026-12-16"). */
  days: Record<string, number>;
  /** Today's daily puzzles: solved first try (true) or not (false). */
  daily: { day: string; done: Record<string, boolean> };
}

const KEY = 'fgr:puzzles';
const EMPTY: Saved = { level: 1, kind: 'all', seen: {}, solved: {}, played: {}, days: {}, daily: { day: '', done: {} } };

export const puzzleState = (): Saved => ({ ...EMPTY, ...load<Partial<Saved>>(KEY, {}) });
const update = (change: Partial<Saved>) => save(KEY, { ...puzzleState(), ...change });

export const rememberChoice = (level: PuzzleLevel, kind: Kind) => update({ level, kind });

const dayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Days in a row with at least one solved puzzle. Today may still be open. */
export function streak(): number {
  const { days } = puzzleState();
  const d = new Date();
  if (!days[dayKey(d)]) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days[dayKey(d)]) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

export const solvedToday = () => puzzleState().days[dayKey()] ?? 0;

/** The next puzzle the user hasn't had at this level; starts over when there are none left. */
export async function nextPuzzle(level: PuzzleLevel, kind: Kind): Promise<Puzzle> {
  const all = await loadPuzzles(level);
  const wanted = KINDS[kind].themes;
  const fits = all.filter((p) => !wanted.length || p.themes.some((t) => wanted.includes(t)));
  const { seen } = puzzleState();
  const had = new Set(seen[level]);
  const fresh = fits.find((p) => !had.has(p.id));
  if (fresh) return fresh;
  const ids = new Set(fits.map((p) => p.id));
  update({ seen: { ...seen, [level]: (seen[level] ?? []).filter((id) => !ids.has(id)) } });
  return fits[0];
}

/** Call once per puzzle. `clean` = solved without a wrong move or help. */
export function recordPuzzle(p: Puzzle, clean: boolean, daily: boolean) {
  const s = puzzleState();
  const today = dayKey();
  const seen = s.seen[p.level] ?? [];
  const days = { ...s.days };
  if (clean || daily) days[today] = (days[today] ?? 0) + 1;
  const done = s.daily.day === today ? s.daily.done : {};
  update({
    seen: seen.includes(p.id) ? s.seen : { ...s.seen, [p.level]: [...seen, p.id] },
    played: { ...s.played, [p.level]: (s.played[p.level] ?? 0) + 1 },
    solved: clean ? { ...s.solved, [p.level]: (s.solved[p.level] ?? 0) + 1 } : s.solved,
    days,
    daily: daily ? { day: today, done: { ...done, [p.id]: clean } } : s.daily,
  });
}

// --- Daily puzzles -----------------------------------------------------------------------

const DAILY_LEVELS: PuzzleLevel[] = [1, 3, 5];

export function dailyPuzzles(): Promise<Puzzle[]> {
  const now = new Date();
  const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
  // 997 shares no factor with the set size, so no puzzle repeats until all were used.
  return Promise.all(DAILY_LEVELS.map(async (l) => loadPuzzles(l).then((all) => all[(day * 997) % all.length])));
}

/** Today's result for a daily puzzle: solved cleanly, finished with help, or not yet. */
export function dailyResult(id: string): boolean | undefined {
  const { daily } = puzzleState();
  return daily.day === dayKey() ? daily.done[id] : undefined;
}
