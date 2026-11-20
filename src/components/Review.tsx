import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Move } from 'chess.js';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Key } from '@lichess-org/chessground/types';
import { Board } from './Board';
import { Icon } from './Icon';
import { Badge, CoachCard, EvalBar, EvalGraph, MoveList, Summary } from './Panels';
import { liveEngine, type EngineLine, type Score } from '../lib/engine';
import {
  buildReview,
  formatScore,
  material,
  positionFens,
  terminalEval,
  uciToSan,
  whiteWinChance,
  type Classification,
  type ParsedGame,
  type PositionEval,
} from '../lib/review';
import { boardBadge, META } from '../lib/icons';
import { play, playMove, setSoundEnabled, setSoundVolume, soundEnabled, soundVolume } from '../lib/sounds';

type RetryStatus = 'waiting' | 'checking' | 'correct' | 'wrong' | 'revealed';
type Mode =
  | { kind: 'review' }
  // ucis is the whole line, cursor how many of its moves are on the board (the
  // rest can be stepped forward into again); best marks moves that were the engine's choice.
  | { kind: 'explore'; basePly: number; ucis: string[]; cursor: number; best: boolean[] }
  | { kind: 'retry'; ply: number; status: RetryStatus; tried?: string; note?: string };

const BAD: Classification[] = ['mistake', 'miss', 'blunder'];
const NO_BEST_ARROW: Classification[] = ['best', 'book', 'forced', 'brilliant', 'great'];

interface Props {
  game: ParsedGame;
  evals: PositionEval[];
  initialOrientation: 'white' | 'black';
  onBack: () => void;
}

const PIECE_NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' } as const;

const sq = (uci: string) => [uci.slice(0, 2), uci.slice(2, 4)] as [Key, Key];
const uciOf = (m: Move) => m.from + m.to + (m.promotion ?? '');

function playUci(fen: string, uci: string): Move | null {
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return null;
  }
}

function fmtClock(clk: string): string {
  // "0:09:58.4" -> "9:58"
  const [h, m, s] = clk.split(':');
  const secs = s.split('.')[0];
  return Number(h) > 0 ? `${Number(h)}:${m}:${secs}` : `${Number(m)}:${secs}`;
}

export function Review({ game, evals, initialOrientation, onBack }: Props) {
  const review = useMemo(() => buildReview(game, evals), [game, evals]);
  const fens = useMemo(() => positionFens(game), [game]);
  const n = game.moves.length;

  const [ply, setPly] = useState(0);
  const [orientation, setOrientation] = useState(initialOrientation);
  const [mode, setMode] = useState<Mode>({ kind: 'review' });
  const [tab, setTab] = useState<'summary' | 'moves'>('summary');
  const [showEngine, setShowEngine] = useState(false);
  // The accuracy reveal plays the first time the report shows, not on every tab switch.
  const reportShown = useRef(false);
  useEffect(() => {
    if (tab === 'summary') reportShown.current = true;
  });
  const [live, setLive] = useState<{ fen: string; lines: EngineLine[]; score?: Score } | null>(null);

  // --- Position currently on the board -------------------------------------
  const explore = useMemo(() => {
    if (mode.kind !== 'explore') return null;
    const moves: Move[] = [];
    let fen = fens[mode.basePly];
    for (const u of mode.ucis.slice(0, mode.cursor)) {
      const m = playUci(fen, u);
      if (!m) break;
      moves.push(m);
      fen = m.after;
    }
    return { fen, moves };
  }, [mode, fens]);

  const retryMove = mode.kind === 'retry' ? review.moves[mode.ply - 1] : undefined;
  const retryTried = mode.kind === 'retry' && mode.tried ? playUci(retryMove!.move.before, mode.tried) : null;

  let fen: string;
  let shownMove: Move | undefined; // the move that led to the position on the board
  if (explore) {
    fen = explore.fen;
    shownMove = explore.moves.at(-1) ?? game.moves[mode.kind === 'explore' ? mode.basePly - 1 : -1];
  } else if (retryMove) {
    fen = retryTried?.after ?? retryMove.move.before;
    shownMove = retryTried ?? game.moves[retryMove.ply - 2];
  } else {
    fen = fens[ply];
    shownMove = game.moves[ply - 1];
  }
  const lastMove: [string, string] | undefined = shownMove && [shownMove.from, shownMove.to];

  // --- Sounds: a "board set up" sound on open, then each move's sound ----------
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return; // StrictMode runs effects twice in dev
    opened.current = true;
    play('start');
  }, []);
  const prevFen = useRef(fen);
  useEffect(() => {
    if (prevFen.current !== fen) playMove(shownMove);
    prevFen.current = fen;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the position changes
  }, [fen]);

  // --- Live engine for explore mode ------------------------------------------
  useEffect(() => {
    if (mode.kind !== 'explore') {
      setLive(null);
      return;
    }
    const t = terminalEval(fen);
    if (t) {
      setLive({ fen, lines: [], score: t.score });
      return;
    }
    const engine = liveEngine();
    engine.cancelAll();
    setLive({ fen, lines: [] });
    void engine.analyze(fen, { depth: 22, multiPv: 3 }, (lines) => setLive({ fen, lines, score: lines[0]?.score }));
    return () => engine.cancelAll();
  }, [mode.kind, fen]);

  // --- Best move button: plays the engine's choice on the board -----------------
  const bestUci =
    mode.kind === 'review'
      ? evals[ply]?.lines[0]?.move
      : mode.kind === 'explore'
        ? live?.fen === fen
          ? live.lines[0]?.move
          : undefined
        : mode.status === 'waiting' || mode.status === 'revealed'
          ? retryMove?.best?.uci
          : undefined;
  const playBest = () => {
    if (bestUci) onBoardMove(bestUci, true);
  };

  // --- Navigation ------------------------------------------------------------
  const flip = () => setOrientation((o) => (o === 'white' ? 'black' : 'white'));

  const go = useCallback(
    (p: number) => {
      setMode({ kind: 'review' });
      setPly(Math.max(0, Math.min(n, p)));
    },
    [n],
  );

  // Back and forward step through a line of explored (or best) moves first, and
  // only leave it for the game when stepping past either end.
  const stepBack = () => {
    if (mode.kind === 'explore') {
      if (mode.cursor > 1) setMode({ ...mode, cursor: mode.cursor - 1 });
      else go(mode.basePly);
    } else if (mode.kind === 'retry') go(mode.ply - 1);
    else go(ply - 1);
  };
  const stepForward = () => {
    if (mode.kind === 'explore') {
      if (mode.cursor < mode.ucis.length) setMode({ ...mode, cursor: mode.cursor + 1 });
      else go(mode.basePly + 1);
    } else if (mode.kind === 'retry') go(mode.ply);
    else go(ply + 1);
  };

  const nextBad = useCallback(
    (from: number, color = orientation[0] as 'w' | 'b') =>
      review.moves.find((m) => m.ply > from && m.move.color === color && BAD.includes(m.classification)),
    [review, orientation],
  );

  const jumpTo = (c: Classification, color: 'w' | 'b') => {
    const list = review.moves.filter((m) => m.classification === c && m.move.color === color);
    const next = list.find((m) => m.ply > ply) ?? list[0];
    if (next) {
      go(next.ply);
      setTab('moves');
    }
  };

  const startRetry = (p: number) => {
    setTab('moves');
    setPly(p);
    setMode({ kind: 'retry', ply: p, status: 'waiting' });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Leave keys to fields that use them (text, and the volume slider when
      // reached by keyboard); checkboxes and buttons don't need arrows.
      if ((e.target as HTMLElement).closest('textarea, select, input:not([type=checkbox]):not([type=radio])')) return;
      if (e.key === 'ArrowLeft') stepBack();
      else if (e.key === 'ArrowRight') stepForward();
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(n);
      else if (e.key === 'Escape') go(mode.kind === 'explore' ? mode.basePly : ply);
      else if (e.key === 'f') flip();
      else if (e.key === 'b' && !e.ctrlKey && !e.metaKey && !e.altKey) playBest();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- playBest and the steps follow these
  }, [mode, ply, n, go, bestUci]);

  // --- Moves made on the board -------------------------------------------------
  const onBoardMove = (uci: string, isBest = false) => {
    if (mode.kind === 'review') {
      if (ply < n && uci === uciOf(game.moves[ply])) setPly(ply + 1);
      else setMode({ kind: 'explore', basePly: ply, ucis: [uci], cursor: 1, best: [isBest || uci === bestUci] });
      setTab('moves');
    } else if (mode.kind === 'explore') {
      const { cursor } = mode;
      // The same move as the next one in the line just steps into it, keeping the rest.
      if (mode.ucis[cursor] === uci) {
        setMode({ ...mode, cursor: cursor + 1, best: mode.best.map((b, i) => (i === cursor ? b || isBest : b)) });
      } else {
        setMode({
          ...mode,
          ucis: [...mode.ucis.slice(0, cursor), uci],
          best: [...mode.best.slice(0, cursor), isBest || uci === bestUci],
          cursor: cursor + 1,
        });
      }
    } else if (mode.kind === 'retry' && retryMove) {
      setTab('moves');
      checkRetry(mode.ply, uci);
    }
  };

  const checkRetry = (retryPly: number, uci: string) => {
    const target = review.moves[retryPly - 1];
    const after = playUci(target.move.before, uci);
    if (!after) return;
    const finish = (correct: boolean, note?: string) => {
      play(correct ? 'correct' : 'wrong', 0.15);
      setMode((m) => (m.kind === 'retry' && m.tried === uci ? { ...m, status: correct ? 'correct' : 'wrong', note } : m));
      if (!correct) {
        setTimeout(() => {
          setMode((m) =>
            m.kind === 'retry' && m.tried === uci && m.status === 'wrong'
              ? { ...m, status: 'waiting', tried: undefined }
              : m,
          );
        }, 900);
      }
    };
    setMode({ kind: 'retry', ply: retryPly, status: 'checking', tried: uci });
    if (uci === target.best?.uci) return finish(true);
    if (uci === uciOf(target.move)) return finish(false, `${after.san} is the move you played — find something better.`);
    // Any other move: ask the engine whether it is (almost) as good as the best one.
    const term = terminalEval(after.after);
    const judge = (score: Score) => {
      const w = whiteWinChance(score);
      const winMover = target.move.color === 'w' ? w : 1 - w;
      const ok = target.winBefore - winMover < 0.03;
      finish(ok, ok ? undefined : `${after.san} isn’t it — try again.`);
    };
    if (term) return judge(term.score);
    const engine = liveEngine();
    engine.cancelAll();
    void engine.analyze(after.after, { depth: 14, multiPv: 1 }).then((lines) => lines?.[0] && judge(lines[0].score));
  };

  // --- Board decorations ---------------------------------------------------------
  const shapes = useMemo<DrawShape[]>(() => {
    const s: DrawShape[] = [];
    const arrow = (uci: string, brush: string) => {
      const [orig, dest] = sq(uci);
      s.push({ orig, dest, brush });
    };
    if (mode.kind === 'review' && ply > 0) {
      const m = review.moves[ply - 1];
      if (m.best && !NO_BEST_ARROW.includes(m.classification)) arrow(m.best.uci, 'green');
      s.push({ orig: m.move.to as Key, customSvg: { html: boardBadge(m.classification) } });
    }
    if (mode.kind === 'review' && showEngine && evals[ply]?.lines[0]) arrow(evals[ply].lines[0].move, 'blue');
    if (mode.kind === 'explore' && live?.fen === fen && live.lines[0]) arrow(live.lines[0].move, 'blue');
    if (mode.kind === 'explore' && mode.best[mode.cursor - 1] && shownMove) {
      s.push({ orig: shownMove.to as Key, customSvg: { html: boardBadge('best') } });
    }
    if (mode.kind === 'retry' && retryMove?.best) {
      if (mode.status === 'revealed') arrow(retryMove.best.uci, 'green');
      if (mode.status === 'correct' && mode.tried) {
        s.push({ orig: mode.tried.slice(2, 4) as Key, customSvg: { html: boardBadge('best') } });
      }
    }
    return s;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- shownMove follows mode and ply
  }, [mode, ply, review, showEngine, evals, live, fen, retryMove]);

  // The last move's squares take the colour of its rating, like chess.com's review.
  const lastMoveColor =
    mode.kind === 'review' && ply > 0
      ? META[review.moves[ply - 1].classification].color
      : (mode.kind === 'explore' && mode.best[mode.cursor - 1]) || (mode.kind === 'retry' && mode.status === 'correct')
        ? META.best.color
        : undefined;

  const boardScore: Score | undefined =
    mode.kind === 'explore' ? live?.score : mode.kind === 'retry' ? evals[retryMove!.ply - 1].score : evals[ply].score;

  // --- Players ---------------------------------------------------------------
  const h = game.headers;
  const mat = material(fen);
  const player = (color: 'w' | 'b') => {
    const name = (color === 'w' ? h.White : h.Black) || (color === 'w' ? 'White' : 'Black');
    const elo = color === 'w' ? h.WhiteElo : h.BlackElo;
    const shownPly = mode.kind === 'retry' ? mode.ply - 1 : mode.kind === 'explore' ? mode.basePly : ply;
    let clock: string | undefined;
    for (let i = shownPly; i >= 1; i--) {
      if (game.moves[i - 1].color === color && game.clocks[i - 1]) {
        clock = fmtClock(game.clocks[i - 1]!);
        break;
      }
    }
    const turn = new Chess(fen).turn() === color;
    const { captured, lead } = mat[color];
    const them = color === 'w' ? 'black' : 'white';
    return (
      <div className="player">
        <span className={`player-avatar ${color}`} aria-hidden>
          {name[0]?.toUpperCase()}
        </span>
        <div className="player-info">
          <div className="player-line">
            <span className="player-name">{name}</span>
            {elo && <span className="player-elo">({elo})</span>}
          </div>
          <div
            className="captured"
            aria-label={captured.length ? `Captured: ${captured.map((t) => PIECE_NAME[t]).join(', ')}` : undefined}
          >
            {/* <piece> is chessground's own tag (so its piece images apply); React doesn't know it. */}
            <span
              className="cg-wrap"
              dangerouslySetInnerHTML={{
                __html: captured
                  .map((t, k) => `<piece class="${PIECE_NAME[t]} ${them}${captured[k - 1] === t ? ' same' : ''}"></piece>`)
                  .join(''),
              }}
            />
            {lead > 0 && <span className="lead">+{lead}</span>}
          </div>
        </div>
        {clock && <span className={`player-clock ${turn ? 'running' : ''}`}>{clock}</span>}
      </div>
    );
  };
  const topColor = orientation === 'white' ? 'b' : 'w';
  const opening = review.opening?.replace(/^[A-E]\d\d /, '') ?? openingFromHeaders(h);

  return (
    <div className="review">
      <div className="board-col">
        {player(topColor)}
        <div className="board-row">
          <EvalBar score={boardScore} orientation={orientation} />
          <div className="board-wrap">
            <Board
              fen={fen}
              orientation={orientation}
              lastMove={lastMove}
              lastMoveColor={lastMoveColor}
              shapes={shapes}
              movable={mode.kind !== 'retry' || mode.status === 'waiting'}
              onMove={onBoardMove}
            />
          </div>
        </div>
        {player(topColor === 'w' ? 'b' : 'w')}
      </div>

      <aside className="panel">
        <div className="panel-head">
          <button className="icon-btn" onClick={onBack} title="Back to games" aria-label="Back to games">
            <Icon name="back" size={22} />
          </button>
          <div className="panel-title">
            <div>
              {h.White} vs {h.Black} <span className="muted">{h.Result}</span>
            </div>
            {opening && <div className="muted small">{opening}</div>}
          </div>
          <div className="head-actions">
            <button className="icon-btn" onClick={flip} title="Flip board" aria-label="Flip board">
              <Icon name="flip" />
            </button>
            <SoundControl compact />
          </div>
        </div>

        <div className="tabs">
          <button className={tab === 'summary' ? 'on' : ''} onClick={() => setTab('summary')}>
            Report
          </button>
          <button className={tab === 'moves' ? 'on' : ''} onClick={() => setTab('moves')}>
            Moves
          </button>
        </div>

        <div className={`panel-body ${tab}`}>
          {tab === 'summary' && (
            <>
              <Summary
                review={review}
                white={h.White || 'White'}
                black={h.Black || 'Black'}
                animate={!reportShown.current}
                onJump={jumpTo}
              />
              <div className="summary-actions">
                <button
                  className="primary"
                  onClick={() => {
                    setTab('moves');
                    if (ply === 0) go(1);
                  }}
                >
                  Start review
                </button>
                {nextBad(0) && (
                  <button onClick={() => startRetry(nextBad(0)!.ply)}>
                    Retry {orientation === 'white' ? 'White' : 'Black'}’s mistakes
                  </button>
                )}
              </div>
            </>
          )}

          {tab === 'moves' && (
            <>
              {mode.kind === 'review' && (
                <>
                  <CoachCard m={review.moves[ply - 1]} opening={opening} />
                  <div className="coach-actions">
                    {ply > 0 && BAD.includes(review.moves[ply - 1].classification) && (
                      <button onClick={() => startRetry(ply)}>
                        <Icon name="retry" size={18} />
                        Retry
                      </button>
                    )}
                    {nextBad(ply) && (
                      <button onClick={() => go(nextBad(ply)!.ply)}>
                        Next mistake
                        <Icon name="next" size={18} />
                      </button>
                    )}
                    <label className="toggle">
                      <input type="checkbox" checked={showEngine} onChange={(e) => setShowEngine(e.target.checked)} />
                      Engine arrow
                    </label>
                  </div>
                </>
              )}
              {mode.kind === 'explore' && (
                <ExplorePanel
                  live={live}
                  fen={fen}
                  line={explore!.moves.map((m) => m.san)}
                  onExit={() => go(mode.basePly)}
                />
              )}
              {mode.kind === 'retry' && retryMove && (
                <RetryPanel
                  status={mode.status}
                  note={mode.note}
                  san={retryMove.move.san}
                  classification={retryMove.classification}
                  color={retryMove.move.color}
                  bestSan={retryMove.best?.san}
                  onReveal={() => setMode({ ...mode, status: 'revealed', tried: undefined })}
                  onNext={() => {
                    const nb = nextBad(mode.ply, retryMove.move.color);
                    if (nb) startRetry(nb.ply);
                    else go(mode.ply);
                  }}
                  hasNext={!!nextBad(mode.ply, retryMove.move.color)}
                  onExit={() => go(mode.ply)}
                />
              )}
              <MoveList moves={review.moves} ply={mode.kind === 'review' ? ply : -1} onSelect={go} />
            </>
          )}
        </div>

        <EvalGraph review={review} ply={ply} onSelect={go} />
        <div className="nav">
          <button className="step" onClick={() => go(0)} title="Start (Home)" aria-label="First move">
            <Icon name="first" size={24} />
          </button>
          <button className="step main" onClick={stepBack} title="Previous (←)" aria-label="Previous move">
            <Icon name="prev" size={28} />
          </button>
          <button
            className="step main"
            onClick={stepForward}
            title="Next (→)"
            aria-label="Next move"
          >
            <Icon name="next" size={28} />
          </button>
          <button className="step" onClick={() => go(n)} title="End (End)" aria-label="Last move">
            <Icon name="last" size={24} />
          </button>
          <button
            className="best-btn"
            onClick={playBest}
            disabled={!bestUci}
            title="Play the best move (b)"
            aria-label="Play the best move"
          >
            <Badge c="best" size={20} />
            <span>Best</span>
          </button>
          <button className="flip" onClick={flip} title="Flip board (f)" aria-label="Flip board">
            <Icon name="flip" />
          </button>
          <SoundControl />
        </div>
      </aside>
    </div>
  );
}

/** Mute button plus volume slider; `compact` (phone top bar) is just the button. */
function SoundControl({ compact = false }: { compact?: boolean }) {
  const [on, setOn] = useState(soundEnabled);
  const [vol, setVol] = useState(soundVolume);
  const level = on ? vol : 0;
  const icon = level === 0 ? 'volumeOff' : level < 0.35 ? 'volumeLow' : level < 0.7 ? 'volumeMid' : 'volumeHigh';
  const toggle = () => {
    setSoundEnabled(!on);
    setOn(!on);
    if (!on) play('move');
  };
  const change = (v: number) => {
    setVol(v);
    setSoundVolume(v);
    if (!on && v > 0) {
      setSoundEnabled(true);
      setOn(true);
    }
  };
  const button = (
    <button
      className="icon-btn"
      onClick={toggle}
      title={on ? 'Mute move sounds' : 'Turn move sounds on'}
      aria-label={on ? 'Mute move sounds' : 'Turn move sounds on'}
    >
      <Icon name={icon} />
    </button>
  );
  if (compact) return button;
  return (
    <div className="sound">
      {button}
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={level}
        title={`Volume ${Math.round(level * 100)}%`}
        aria-label="Move sound volume"
        onChange={(e) => change(Number(e.target.value))}
        // Let the user hear the new level when they let go, and hand the
        // keyboard back to the game so the arrow keys step through moves again.
        onPointerUp={(e) => {
          play('move');
          e.currentTarget.blur();
        }}
        onKeyUp={() => play('move')}
      />
    </div>
  );
}

function openingFromHeaders(h: Record<string, string>): string | undefined {
  // chess.com PGNs carry e.g. [ECOUrl "https://www.chess.com/openings/Italian-Game-Two-Knights"]
  const slug = h.ECOUrl?.split('/openings/')[1];
  return slug ? decodeURIComponent(slug).replace(/-/g, ' ') : h.Opening;
}

function ExplorePanel({
  live,
  fen,
  line,
  onExit,
}: {
  live: { fen: string; lines: EngineLine[]; score?: Score } | null;
  fen: string;
  line: string[];
  onExit: () => void;
}) {
  const lines = live?.fen === fen ? live.lines : [];
  return (
    <div className="coach explore">
      <div className="coach-title">
        <span>Exploring</span>
        <span className="coach-eval">{live?.score ? formatScore(live.score) : '…'}</span>
      </div>
      <div className="coach-line">{line.join(' ')}</div>
      <div className="engine-lines">
        {lines.length === 0 && live?.score === undefined && <div className="muted small">Thinking…</div>}
        {lines.map((l, i) => (
          <div key={i} className="engine-line">
            <span className={`pill ${l.score.cp >= 0 ? 'pos' : 'neg'}`}>{formatScore(l.score)}</span>
            <span>{uciToSan(fen, l.pv, 8).join(' ')}</span>
            <span className="muted small">d{l.depth}</span>
          </div>
        ))}
      </div>
      <div className="coach-actions">
        <button onClick={onExit}>← Back to game</button>
        <span className="muted small">← → step through the line · Esc exits</span>
      </div>
    </div>
  );
}

function RetryPanel(p: {
  status: RetryStatus;
  note?: string;
  san: string;
  classification: Classification;
  color: 'w' | 'b';
  bestSan?: string;
  hasNext: boolean;
  onReveal: () => void;
  onNext: () => void;
  onExit: () => void;
}) {
  const side = p.color === 'w' ? 'White' : 'Black';
  return (
    <div className={`coach retry ${p.status}`}>
      <div className="coach-title">
        <Badge c={p.classification} size={22} />
        <span>
          Retry: <b>{p.san}</b> was a {p.classification}
        </span>
      </div>
      <div className="coach-text">
        {p.status === 'waiting' && (p.note ?? `Find a better move for ${side}.`)}
        {p.status === 'checking' && 'Checking…'}
        {p.status === 'wrong' && (p.note ?? 'Not quite — try again.')}
        {p.status === 'correct' && '✅ Correct! That’s the move.'}
        {p.status === 'revealed' && (
          <>
            The best move was <b>{p.bestSan}</b>.
          </>
        )}
      </div>
      <div className="coach-actions">
        {(p.status === 'waiting' || p.status === 'wrong') && <button onClick={p.onReveal}>Show solution</button>}
        {(p.status === 'correct' || p.status === 'revealed') && p.hasNext && (
          <button className="primary" onClick={p.onNext}>
            Next mistake ›
          </button>
        )}
        <button onClick={p.onExit}>Back to review</button>
      </div>
    </div>
  );
}
