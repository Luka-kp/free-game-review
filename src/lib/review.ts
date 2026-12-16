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

/** How much a player of this rating gets out of an advantage, as a scale on the
 *  win-chance curve. chess.com's expected points depend on rating: being a
 *  piece up is close to decisive for a master and less so for a beginner, so
 *  the same engine swing costs a lower-rated player fewer expected points.
 *  chess.com doesn't publish its curve. The low end is fitted to its reviews
 *  of two long games between 700-800 rated players (246 moves); the slope
 *  towards stronger players is a guess. */
export function ratingScale(rating?: number): number {
  const r = rating && rating > 0 ? rating : 1500;
  return Math.max(0.64, Math.min(0.95, 0.7 + (r - 750) * 0.0002));
}

/** The flatter curve accuracy was fitted with (see moveAccuracy). */
function accuracyScale(rating?: number): number {
  const r = rating && rating > 0 ? rating : 1500;
  return Math.max(0.42, Math.min(0.85, 0.46 + (r - 700) * 0.00026));
}

/** White's expected points (0..1) as chess.com-style reviews see them at a rating. */
export function ratedWhiteWin(score: Score, scale: number, cap = 1000): number {
  const cp = Math.max(-cap, Math.min(cap, score.cp));
  return 1 / (1 + Math.exp(-0.00368208 * scale * cp));
}

/** Per-move accuracy from the mover's expected points (0..1) before and
 *  after, on the accuracy curve (`scale`, see accuracyScale). Lichess's curve
 *  shape with a steeper constant at club level, easing back to lichess's own
 *  towards strong players. */
function moveAccuracy(winBefore: number, winAfter: number, scale: number): number {
  if (winAfter >= winBefore) return 100;
  const diff = (winBefore - winAfter) * 100;
  const k = ACC_K - (scale - 0.46) * (ACC_K - 0.085) / 0.39;
  const raw = 103.1668100711649 * Math.exp(-k * diff) - 3.166924740191411;
  return Math.max(0, Math.min(100, raw));
}

const ACC_K = 0.13;
const ACC_FLOOR = 20;

/** A game's accuracy: halfway between the plain average of its moves and
 *  their harmonic mean, which bad moves pull down much harder (lichess blends
 *  the same two). Fitted, with the constants above, against chess.com's own
 *  accuracy for the user's reviewed games between ~700-rated players: about
 *  3 points off on average, when chess.com itself moves by about that much
 *  between two reviews of the same game. An average alone ran too high in
 *  games full of blunders. */
function gameAccuracy(moves: ReviewedMove[]): { w: number; b: number } {
  const avg = (color: 'w' | 'b') => {
    const accs = moves.filter((m) => m.move.color === color).map((m) => m.accuracy);
    if (!accs.length) return 0;
    const mean = accs.reduce((a, b) => a + b, 0) / accs.length;
    const harmonic = accs.length / accs.reduce((a, b) => a + 1 / Math.max(b, ACC_FLOOR), 0);
    return (mean + harmonic) / 2;
  };
  return { w: avg('w'), b: avg('b') };
}

// --- Classification -----------------------------------------------------------

const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** How far below where you stood before the opponent's mistake you can end up
 *  for letting it go to still be a Miss (in expected points). */
const GIFT_SLACK = 0.15;

/** Expected-points-lost thresholds chess.com documents for its classifications. */
function byLoss(loss: number): Classification {
  if (loss < 0.02) return 'excellent';
  if (loss < 0.05) return 'good';
  if (loss < 0.1) return 'inaccuracy';
  if (loss < 0.2) return 'mistake';
  return 'blunder';
}

/** How many expected points the runner-up must give away for the best move
 *  to be Great: 0.2 for strong players, down to 0.09 at club level, where
 *  chess.com is more generous. */
function greatGap(scale: number): number {
  return Math.max(0.09, Math.min(0.2, 0.09 + (scale - 0.7) * 0.44));
}

/** Material (pawns = 1) from `color`'s point of view. */
function balance(fen: string, color: 'w' | 'b'): number {
  let total = 0;
  for (const c of fen.split(' ')[0]) {
    const v = VALUE[c.toLowerCase() as PieceSymbol];
    if (v) total += (c === c.toUpperCase()) === (color === 'w') ? v : -v;
  }
  return total;
}

/** Material the mover ends up losing when the opponent answers `move` with
 *  the engine's line `pv`: the worst count at the points where the mover has
 *  just replied (so exchanges are finished), against what they had before. */
function materialLost(move: Move, pv: string[]): number {
  const start = balance(move.before, move.color);
  let chess: Chess;
  try {
    chess = new Chess(move.after);
  } catch {
    return 0;
  }
  let worst = 0;
  for (let ply = 1; ply <= Math.min(pv.length, 6); ply++) {
    const u = pv[ply - 1];
    try {
      chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    } catch {
      break;
    }
    if (ply % 2 === 0 || chess.isGameOver()) worst = Math.max(worst, start - balance(chess.fen(), move.color));
  }
  return worst;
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

/** Value of what a move captured. A pawn one step from promoting counts as a rook. */
function capturedValue(move: Move): number {
  if (!move.captured) return 0;
  if (move.captured === 'p' && move.to[1] === (move.color === 'w' ? '2' : '7')) return 5;
  return VALUE[move.captured];
}

const uciOf = (m: Move) => m.from + m.to + (m.promotion ?? '');

/** Plays a UCI move; null when it isn't legal. */
export function playUci(fen: string, uci: string): Move | null {
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return null;
  }
}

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
  // Good / Inaccuracy / Mistake / Blunder are judged on expected points at the
  // mover's own rating; accuracy and the special labels use the standard curve.
  const scale = {
    w: ratingScale(Number(game.headers.WhiteElo)),
    b: ratingScale(Number(game.headers.BlackElo)),
  };
  const ratedWin = (score: Score, color: 'w' | 'b') => {
    const w = ratedWhiteWin(score, scale[color]);
    return color === 'w' ? w : 1 - w;
  };
  // Accuracy lets won positions count for longer (cap 1500) than the labels do.
  const accScale = {
    w: accuracyScale(Number(game.headers.WhiteElo)),
    b: accuracyScale(Number(game.headers.BlackElo)),
  };
  const accWin = (score: Score, color: 'w' | 'b') => {
    const w = ratedWhiteWin(score, accScale[color], 1500);
    return color === 'w' ? w : 1 - w;
  };
  const ratedLoss = (i: number, color: 'w' | 'b') =>
    Math.max(0, ratedWin(evals[i].score, color) - ratedWin(evals[i + 1].score, color));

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
      classification: inBook ? 'book' : isBest ? 'best' : byLoss(ratedLoss(i, move.color)),
      loss,
      winBefore,
      winAfter,
      scoreAfter: evals[i + 1].score,
      accuracy: moveAccuracy(accWin(before.score, move.color), accWin(evals[i + 1].score, move.color), accScale[move.color]),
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

    const color = r.move.color;
    const prev = moves[i - 1];
    const prevMove = game.moves[i - 1];
    const lostNow = ratedLoss(i, color);
    const lostByOpponent = prev && prev.classification !== 'book' ? ratedLoss(i - 1, prev.move.color) : 0;

    // Great, as chess.com hands it out at club level: the best move, when it is
    // either the only good one (the runner-up gives away a real share of the
    // game) or the one clearly best way to take a piece the opponent's mistake
    // left hanging. Not when you're losing anyway, and trading back, mating,
    // promoting, saving an attacked piece or simply taking something worth at
    // least as much as the taker are too obvious to count.
    const winNow = ratedWin(before.score, color);
    const gap = second ? ratedWin(before.lines[0].score, color) - ratedWin(second.score, color) : 0;
    const recapture = !!r.move.captured && !!prevMove?.captured && prevMove.to === r.move.to;
    const takesUp = !!r.move.captured && r.move.captured !== 'p' && VALUE[r.move.captured] >= VALUE[r.move.piece];
    const runnerUpWins = !!second && ratedWin(second.score, color) >= 0.68;
    const onlyGood = gap >= greatGap(scale[color]) && !takesUp && (!runnerUpWins || lostByOpponent >= 0.1);
    const punishes =
      lostByOpponent >= 0.1 &&
      !!r.move.captured &&
      r.move.captured !== 'p' &&
      r.move.captured !== r.move.piece &&
      gap >= 0.03;
    if (
      r.classification === 'best' &&
      (onlyGood || punishes) &&
      winNow >= 0.45 &&
      !r.move.san.includes('#') &&
      !recapture &&
      !r.move.isPromotion()
    ) {
      r.classification = 'great';
      return;
    }
    if (lostNow < 0.1 || r.classification === 'best') return;

    // From here the move cost a real share of the game, and chess.com sorts
    // those by what happened rather than by size alone.
    const after = evals[i + 1];
    const mateFor = (score: Score) => (score.mate ? (score.mate > 0 ? 'w' : 'b') : null);
    const them = color === 'w' ? 'b' : 'w';

    // Miss: a chance went begging. You had a mate and let it go; or the best
    // move was a capture in a game you were at least equal in; or the
    // opponent's last move handed you something and you handed it back,
    // ending up about where you were before it.
    const bestUci = before.lines[0]?.move;
    const bestMove = bestUci ? playUci(r.move.before, bestUci) : null;
    const mateMissed = mateFor(before.score) === color && mateFor(after.score) !== color;
    const tacticMissed = !!bestMove?.captured && r.winBefore >= 0.5;
    const baseline = i > 0 ? ratedWin(evals[i - 1].score, color) : winNow;
    const giftMissed = lostByOpponent >= 0.1 && ratedWin(after.score, color) >= baseline - GIFT_SLACK;

    // Blunder: it loses material outright (more than a pawn, once the dust
    // settles) or walks into a forced mate. A position thrown away without
    // either is a Mistake, however large.
    const losesMaterial = materialLost(r.move, after.lines[0]?.pv ?? []) >= 2;
    const getsMated = mateFor(after.score) === them && mateFor(before.score) !== them;

    if (mateMissed) r.classification = 'miss';
    else if (lostNow >= 0.2 && (losesMaterial || getsMated)) r.classification = 'blunder';
    else if (!getsMated && (tacticMissed || giftMissed)) r.classification = 'miss';
    else r.classification = 'mistake';
  });

  const empty = () => Object.fromEntries(CLASSIFICATIONS.map((c) => [c, 0])) as Record<Classification, number>;
  const counts = { w: empty(), b: empty() };
  for (const r of moves) counts[r.move.color][r.classification]++;

  return { moves, whiteWin, accuracy: gameAccuracy(moves), counts, opening };
}

// --- Material ---------------------------------------------------------------

const START_COUNT: Record<PieceSymbol, number> = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 };
const CAPTURE_ORDER: PieceSymbol[] = ['p', 'n', 'b', 'r', 'q'];

export interface SideMaterial {
  /** Enemy pieces this side has taken, weakest first. */
  captured: PieceSymbol[];
  /** Points ahead on the board (0 when level or behind). */
  lead: number;
}

/** What each side has captured and who is ahead, read off the position. */
export function material(fen: string): { w: SideMaterial; b: SideMaterial } {
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 } };
  for (const ch of fen.split(' ')[0]) {
    const type = ch.toLowerCase() as PieceSymbol;
    if (type in START_COUNT) count[ch === type ? 'b' : 'w'][type]++;
  }
  const points = (c: 'w' | 'b') => CAPTURE_ORDER.reduce((sum, t) => sum + count[c][t] * VALUE[t], 0);
  const diff = points('w') - points('b');
  const side = (c: 'w' | 'b'): SideMaterial => {
    const them = count[c === 'w' ? 'b' : 'w'];
    return {
      captured: CAPTURE_ORDER.flatMap((t) => Array<PieceSymbol>(Math.max(0, START_COUNT[t] - them[t])).fill(t)),
      lead: Math.max(0, c === 'w' ? diff : -diff),
    };
  };
  return { w: side('w'), b: side('b') };
}

export function formatScore(score: Score): string {
  if (score.mate !== undefined) {
    if (score.mate === 0) return score.cp > 0 ? '1-0' : '0-1';
    return `${score.mate > 0 ? '' : '-'}M${Math.abs(score.mate)}`;
  }
  const v = score.cp / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(Math.abs(v) >= 10 ? 0 : 1)}`;
}
