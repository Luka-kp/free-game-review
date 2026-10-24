// Turns engine evaluations into a chess.com-style game review:
// move classifications, accuracy and per-player summaries.
import { Chess, type Move, type PieceSymbol } from 'chess.js';
import type { EngineLine, Score } from './engine';
import { bookName, isBookPosition } from './book';

export type Classification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'forced'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder';

export const CLASSIFICATIONS: Classification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'forced',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

/** Evaluation of one position. `lines` are the engine's top moves. */
export interface PositionEval {
  score: Score;
  lines: EngineLine[];
  terminal?: 'checkmate' | 'stalemate' | 'draw';
}

export interface ParsedGame {
  headers: Record<string, string>;
  startFen: string;
  moves: Move[];
  clocks: (string | undefined)[]; // remaining clock after each move, if the PGN has it
}

export interface ReviewedMove {
  ply: number; // 1-based
  move: Move;
  classification: Classification;
  /** Expected points lost by this move (0..1), from the mover's view. */
  loss: number;
  /** Win chance (0..1) for the mover before / after the move. */
  winBefore: number;
  winAfter: number;
  scoreAfter: Score;
  accuracy: number;
  best?: { uci: string; san: string; score: Score; pvSan: string[] };
  clock?: string;
}

export interface GameReview {
  moves: ReviewedMove[];
  /** White's win chance (0..1) for every position, index 0 = start. */
  whiteWin: number[];
  accuracy: { w: number; b: number };
  counts: { w: Record<Classification, number>; b: Record<Classification, number> };
  opening?: string;
}

export function parsePgn(pgn: string): ParsedGame {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const headers = chess.getHeaders() as Record<string, string>;
  const moves = chess.history({ verbose: true });
  const startFen = moves.length ? moves[0].before : chess.fen();
  const clocks = [...pgn.matchAll(/\[%clk\s+([\d:.]+)\]/g)].map((m) => m[1]);
  return { headers, startFen, moves, clocks: moves.map((_, i) => clocks[i]) };
}

export function positionFens(game: ParsedGame): string[] {
  return [game.startFen, ...game.moves.map((m) => m.after)];
}

/** Game-over positions get a fixed score instead of an engine search. */
export function terminalEval(fen: string): PositionEval | null {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) {
    const whiteMated = chess.turn() === 'w';
    return { score: { cp: whiteMated ? -100000 : 100000, mate: 0 }, lines: [], terminal: 'checkmate' };
  }
  if (chess.isStalemate()) return { score: { cp: 0 }, lines: [], terminal: 'stalemate' };
  if (chess.isInsufficientMaterial()) return { score: { cp: 0 }, lines: [], terminal: 'draw' };
  return null;
}

// --- Win chance & accuracy ----------------------------------------------------

/** White's win chance in 0..1 for a score (lichess's published curve). */
export function whiteWinChance(score: Score): number {
  const cp = Math.max(-1000, Math.min(1000, score.cp));
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

/** Per-move accuracy from the mover's win chance (0..1) before and after.
 *  Lichess's curve shape, but steeper: fitted so the game average lands close
 *  to chess.com's accuracy numbers (lichess's own constant is 0.0435). */
function moveAccuracy(winBefore: number, winAfter: number): number {
  if (winAfter >= winBefore) return 100;
  const diff = (winBefore - winAfter) * 100;
  const raw = 103.1668100711649 * Math.exp(-0.085 * diff) - 3.166924740191411;
  return Math.max(0, Math.min(100, raw));
}

function gameAccuracy(moves: ReviewedMove[]): { w: number; b: number } {
  const avg = (color: 'w' | 'b') => {
    const accs = moves.filter((m) => m.move.color === color).map((m) => m.accuracy);
    return accs.length ? accs.reduce((a, b) => a + b, 0) / accs.length : 0;
  };
  return { w: avg('w'), b: avg('b') };
}

// --- Classification -----------------------------------------------------------

const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Expected-points-lost thresholds chess.com documents for its classifications. */
function byLoss(loss: number): Classification {
  if (loss < 0.02) return 'excellent';
  if (loss < 0.05) return 'good';
  if (loss < 0.1) return 'inaccuracy';
  if (loss < 0.2) return 'mistake';
  return 'blunder';
}

/** For each of the waiting side's pieces (not pawns) the side to move can
 *  capture: the material it wins, accounting for one recapture. */
function captureRisks(fen: string): Map<string, number> {
  const risks = new Map<string, number>();
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return risks;
  }
  for (const m of chess.moves({ verbose: true })) {
    if (!m.captured || m.captured === 'p') continue;
    chess.move(m);
    const canRecapture = chess.moves({ verbose: true }).some((r) => r.to === m.to);
    chess.undo();
    const net = VALUE[m.captured] - (canRecapture ? VALUE[m.piece] : 0);
    risks.set(m.to, Math.max(risks.get(m.to) ?? 0, net));
  }
  return risks;
}

/** What the opponent could already capture before `move`: the same position with
 *  the opponent to move. Null when the mover was in check (it can't be flipped). */
function risksBefore(move: Move): Map<string, number> | null {
  if (new Chess(move.before).inCheck()) return null;
  const f = move.before.split(' ');
  f[1] = f[1] === 'w' ? 'b' : 'w';
  f[3] = '-';
  return captureRisks(f.join(' '));
}

/** Material a move newly offers the opponent: pieces it puts (or leaves)
 *  en prise that weren't already capturable before it was played. */
function materialOffered(move: Move): number {
  const after = captureRisks(move.after);
  const before = risksBefore(move);
  let worst = 0;
  for (const [square, net] of after) {
    // Out of check we can't tell what was already hanging, so only the moved piece counts.
    const old = square === move.to ? 0 : before ? (before.get(square) ?? 0) : Infinity;
    if (net > old) worst = Math.max(worst, net);
  }
  return worst;
}

/** The moved piece was under attack, and this move just takes it to safety. */
function isEscape(move: Move): boolean {
  return (risksBefore(move)?.get(move.from) ?? 0) >= 1;
}

/** Value of what a move captured. A pawn one step from promoting counts as a rook. */
function capturedValue(move: Move): number {
  if (!move.captured) return 0;
  if (move.captured === 'p' && move.to[1] === (move.color === 'w' ? '2' : '7')) return 5;
  return VALUE[move.captured];
}

const uciOf = (m: Move) => m.from + m.to + (m.promotion ?? '');

export function uciToSan(fen: string, uci: string[], max = 99): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const u of uci.slice(0, max)) {
    try {
      out.push(chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san);
    } catch {
      break;
    }
  }
  return out;
}

export function buildReview(game: ParsedGame, evals: PositionEval[]): GameReview {
  const fens = positionFens(game);
  const whiteWin = evals.map((e) => whiteWinChance(e.score));
  const moverWin = (i: number, color: 'w' | 'b') => (color === 'w' ? whiteWin[i] : 1 - whiteWin[i]);

  let inBook = true;
  let opening: string | undefined;
  const moves: ReviewedMove[] = game.moves.map((move, i) => {
    const before = evals[i];
    const winBefore = moverWin(i, move.color);
    const winAfter = moverWin(i + 1, move.color);
    const bestLine = before.lines[0];
    const isBest = bestLine?.move === uciOf(move);
    const loss = isBest ? 0 : Math.max(0, winBefore - winAfter);
    const best = bestLine && {
      uci: bestLine.move,
      score: bestLine.score,
      san: uciToSan(fens[i], [bestLine.move])[0] ?? bestLine.move,
      pvSan: uciToSan(fens[i], bestLine.pv, 10),
    };

    inBook = inBook && isBookPosition(move.after);
    if (inBook) opening = bookName(move.after) || opening;

    return {
      ply: i + 1,
      move,
      classification: inBook ? 'book' : isBest ? 'best' : byLoss(loss),
      loss,
      winBefore,
      winAfter,
      scoreAfter: evals[i + 1].score,
      accuracy: moveAccuracy(winBefore, winAfter),
      best,
      clock: game.clocks[i],
    };
  });

  // Second pass: upgrades/downgrades that need context (previous move, alternatives).
  moves.forEach((r, i) => {
    if (r.classification === 'book') return;
    const before = evals[i];
    const legal = new Chess(r.move.before).moves().length;
    if (legal === 1) {
      r.classification = 'forced';
      return;
    }
    const second = before.lines[1];
    const secondWin = second && (r.move.color === 'w' ? whiteWinChance(second.score) : 1 - whiteWinChance(second.score));

    // Brilliant: a (near-)best move that offers a piece for less than it's worth,
    // leaves you OK, beats the quiet alternative (or mates), and wasn't needed
    // just to stay completely winning.
    const bestMates = (before.lines[0]?.score.mate ?? 0) !== 0;
    if (
      r.loss < 0.02 &&
      r.winAfter >= 0.5 &&
      (secondWin === undefined || (secondWin < 0.95 && (r.winBefore - secondWin >= 0.02 || bestMates))) &&
      materialOffered(r.move) - capturedValue(r.move) >= 1
    ) {
      r.classification = 'brilliant';
      return;
    }

    // Great: the only good move — every alternative would be a blunder and would
    // no longer leave you clearly winning. Obvious moves don't count: captures,
    // check evasions, mates, promotions, and moving an attacked piece to safety.
    if (
      r.classification === 'best' &&
      secondWin !== undefined &&
      r.winBefore - secondWin >= 0.2 &&
      secondWin < 0.7 &&
      !r.move.san.includes('#') &&
      !r.move.captured &&
      !r.move.isPromotion() &&
      !new Chess(r.move.before).inCheck() &&
      !isEscape(r.move)
    ) {
      r.classification = 'great';
      return;
    }

    // Miss: the opponent's mistake handed you a winning position and you let it
    // go — without ending up losing, or worse than before their mistake
    // (those are plain mistakes/blunders).
    const prev = moves[i - 1];
    if (
      prev &&
      r.loss >= 0.1 &&
      prev.loss >= 0.1 &&
      prev.classification !== 'book' &&
      r.winBefore >= 0.7 &&
      r.winAfter >= 0.3 &&
      r.winAfter >= moverWin(i - 1, r.move.color) - 0.02
    ) {
      r.classification = 'miss';
    }
  });

  const empty = () => Object.fromEntries(CLASSIFICATIONS.map((c) => [c, 0])) as Record<Classification, number>;
  const counts = { w: empty(), b: empty() };
  for (const r of moves) counts[r.move.color][r.classification]++;

  return { moves, whiteWin, accuracy: gameAccuracy(moves), counts, opening };
}

export function formatScore(score: Score): string {
  if (score.mate !== undefined) {
    if (score.mate === 0) return score.cp > 0 ? '1-0' : '0-1';
    return `${score.mate > 0 ? '' : '-'}M${Math.abs(score.mate)}`;
  }
  const v = score.cp / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(Math.abs(v) >= 10 ? 0 : 1)}`;
}
