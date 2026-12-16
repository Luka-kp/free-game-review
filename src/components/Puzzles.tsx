import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Key } from '@lichess-org/chessground/types';
import { Board } from './Board';
import { Icon } from './Icon';
import { MiniBoard } from './MiniBoard';
import { EvalBar, ExplorePanel, SoundControl } from './Panels';
import { useBack } from '../lib/back';
import { useExplore } from '../lib/explore';
import { boardBadge, META } from '../lib/icons';
import {
  KINDS,
  LEVEL_IDS,
  PUZZLE_LEVELS,
  dailyPuzzles,
  dailyResult,
  explainThemes,
  nextPuzzle,
  puzzleState,
  recordPuzzle,
  rememberChoice,
  solvedToday,
  streak,
  type Kind,
  type Puzzle,
  type PuzzleLevel,
} from '../lib/puzzles';
import { playUci } from '../lib/review';
import { play, playMove } from '../lib/sounds';

/** What is being solved: an endless run, or one of today's three. */
type Run = { kind: 'endless' } | { kind: 'daily'; index: number };

/** The position the solver sees first: after the opponent's move. */
const startFen = (p: Puzzle) => playUci(p.fen, p.moves[0])!.after;
const solverIsBlack = (p: Puzzle) => p.fen.split(' ')[1] === 'w';

export function Puzzles({ onFullScreen, reset }: { onFullScreen: (on: boolean) => void; reset: number }) {
  const [saved] = useState(puzzleState);
  const [level, setLevel] = useState<PuzzleLevel>(saved.level);
  const [kind, setKind] = useState<Kind>(saved.kind);
  const [daily, setDaily] = useState<Puzzle[]>([]);
  const [run, setRun] = useState<Run | null>(null);
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    // Also refreshed when coming back from a puzzle, in case midnight passed.
    if (!run) dailyPuzzles().then(setDaily, (e: Error) => setError(e.message));
  }, [run]);
  useEffect(() => setRun(null), [reset]);
  useLayoutEffect(() => {
    onFullScreen(!!run);
    window.scrollTo(0, 0);
    return () => onFullScreen(false);
  }, [run, onFullScreen]);

  const choose = (l: PuzzleLevel, k: Kind) => {
    setLevel(l);
    setKind(k);
    rememberChoice(l, k);
  };
  const start = async (l = level, k = kind) => {
    setError('');
    try {
      setPuzzle(await nextPuzzle(l, k));
      setRun({ kind: 'endless' });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const startDaily = (index: number) => {
    setPuzzle(daily[index]);
    setRun({ kind: 'daily', index });
  };

  if (run && puzzle) {
    const openDaily = daily.findIndex((d, i) => dailyResult(d.id) === undefined && !(run.kind === 'daily' && i === run.index));
    return (
      <PuzzlePlay
        key={puzzle.id}
        puzzle={puzzle}
        daily={run.kind === 'daily'}
        onBack={() => setRun(null)}
        nextLabel={run.kind === 'endless' ? 'Next puzzle' : openDaily >= 0 ? 'Next daily puzzle' : 'More puzzles'}
        onNext={() => (run.kind === 'daily' && openDaily >= 0 ? startDaily(openDaily) : void start())}
        harder={
          run.kind === 'endless' && level < 6
            ? {
                name: PUZZLE_LEVELS[(level + 1) as PuzzleLevel].name,
                go: () => {
                  choose((level + 1) as PuzzleLevel, kind);
                  void start((level + 1) as PuzzleLevel, kind);
                },
              }
            : undefined
        }
      />
    );
  }

  const state = puzzleState();
  const days = streak();
  const today = solvedToday();
  const date = new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

  return (
    <main className="home puzzles">
      <div className="page-head">
        <h1>Puzzles</h1>
        <div className="puzzle-stats">
          {days > 0 && (
            <span className="streak" title="Days in a row with a solved puzzle">
              <Icon name="fire" size={18} />
              {days} {days === 1 ? 'day' : 'days'}
            </span>
          )}
          {today > 0 && <span className="muted">{today} done today</span>}
        </div>
      </div>
      {error && <div className="error">{error}</div>}

      <div className="games-head">
        <h2>Today’s puzzles</h2>
        <span className="muted">{date}</span>
      </div>
      <div className="daily-grid">
        {daily.map((p, i) => {
          const result = dailyResult(p.id);
          return (
            <button key={p.id} className="daily" onClick={() => startDaily(i)}>
              <MiniBoard board={startFen(p)} flipped={solverIsBlack(p)} />
              <span className="daily-info">
                <b>{PUZZLE_LEVELS[p.level].name}</b>
                <span className="muted small">
                  {result === undefined ? `${solverIsBlack(p) ? 'Black' : 'White'} to move` : result ? 'Solved' : 'Done with help'}
                </span>
              </span>
              {result !== undefined && (
                <span className={`daily-mark ${result ? 'good' : ''}`}>
                  <Icon name="check" size={18} />
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="games-head">
        <h2>Practice as many as you like</h2>
      </div>
      <div className="level-grid" role="radiogroup" aria-label="Puzzle level">
        {LEVEL_IDS.map((l) => (
          <button key={l} role="radio" aria-checked={level === l} className={`level-card ${level === l ? 'on' : ''}`} onClick={() => choose(l, kind)}>
            <span className="level-name">
              {PUZZLE_LEVELS[l].name}
              <small>{PUZZLE_LEVELS[l].rating}</small>
            </span>
            <span className="level-note">{PUZZLE_LEVELS[l].note}</span>
            {!!state.played[l] && (
              <span className="level-score">
                {state.solved[l] ?? 0} of {state.played[l]} solved first try
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="filters kinds" role="group" aria-label="Kind of puzzle">
        {(Object.keys(KINDS) as Kind[]).map((k) => (
          <button key={k} className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => choose(level, k)}>
            {KINDS[k].name}
          </button>
        ))}
      </div>
      <button className="primary start-puzzles" onClick={() => void start()}>
        Start puzzles
      </button>
    </main>
  );
}

type Status = 'intro' | 'solve' | 'reply' | 'wrong' | 'showing' | 'done';

/** Puzzles solved cleanly in a row, to suggest a harder level. */
let inARow = 0;

function PuzzlePlay({
  puzzle,
  daily,
  onBack,
  onNext,
  nextLabel,
  harder,
}: {
  puzzle: Puzzle;
  daily: boolean;
  onBack: () => void;
  onNext: () => void;
  nextLabel: string;
  harder?: { name: string; go: () => void };
}) {
  useBack(onBack);
  const black = solverIsBlack(puzzle);
  const me = black ? 'Black' : 'White';
  const orientation = black ? 'black' : 'white';

  const line = useMemo(() => {
    let fen = puzzle.fen;
    return puzzle.moves.map((u) => {
      const m = playUci(fen, u)!;
      fen = m.after;
      return m;
    });
  }, [puzzle]);
  const n = line.length;

  const [step, setStep] = useState(0); // moves of the solution on the board
  const [status, setStatus] = useState<Status>('intro');
  const [tried, setTried] = useState<string | null>(null);
  const [missed, setMissed] = useState<string | null>(null); // the last wrong move here
  const [hint, setHint] = useState(0);
  const [helped, setHelped] = useState(false); // a wrong move, hint or the solution
  const [view, setView] = useState<number | null>(null); // looking back once it's over
  const explore = useExplore();

  const at = view ?? step;
  const baseFen = at === 0 ? puzzle.fen : line[at - 1].after;
  // Another checkmate than the planned one stays on the board: it solves the puzzle too.
  const triedMove = tried && view === null ? playUci(baseFen, tried) : null;
  const fen = explore.on ? explore.fen : (triedMove?.after ?? baseFen);
  const shownMove = explore.on ? (explore.moves.at(-1) ?? line[n - 1]) : (triedMove ?? line[at - 1]);

  const prevFen = useRef(fen);
  useEffect(() => {
    if (prevFen.current !== fen && status !== 'wrong') playMove(shownMove);
    prevFen.current = fen;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the position changes
  }, [fen]);

  // The opponent's moves, and the rest of the solution once it was asked for.
  useEffect(() => {
    if (status !== 'intro' && status !== 'reply' && status !== 'showing') return;
    const t = setTimeout(
      () => {
        const to = step + 1;
        setStep(to);
        if (to === n) setStatus('done');
        else if (status !== 'showing') setStatus('solve');
      },
      status === 'showing' ? 800 : status === 'intro' ? 700 : 450,
    );
    return () => clearTimeout(t);
  }, [status, step, n]);

  useEffect(() => {
    if (status !== 'wrong') return;
    const t = setTimeout(() => {
      setTried(null);
      setStatus('solve');
    }, 850);
    return () => clearTimeout(t);
  }, [status]);

  const recorded = useRef(false);
  useEffect(() => {
    if (status !== 'done' || recorded.current) return;
    recorded.current = true;
    recordPuzzle(puzzle, !helped, daily);
    inARow = helped ? 0 : inARow + 1;
    if (!helped) play('correct', 0.2);
  }, [status, helped, puzzle, daily]);

  const onMove = (uci: string) => {
    if (explore.on) return explore.play(uci);
    if (status !== 'solve') return;
    const m = playUci(baseFen, uci);
    if (!m) return;
    if (uci === puzzle.moves[step]) {
      setHint(0);
      setMissed(null);
      setStep(step + 1);
      setStatus(step + 1 === n ? 'done' : 'reply');
      return;
    }
    setTried(uci);
    if (new Chess(m.after).isCheckmate()) return setStatus('done');
    setHelped(true);
    setMissed(m.san);
    setStatus('wrong');
    play('wrong', 0.1);
  };

  const over = status === 'done';
  const shapes = useMemo<DrawShape[]>(() => {
    const badge = (sq: string, c: 'best' | 'miss') => ({ orig: sq as Key, customSvg: { html: boardBadge(c) } });
    if (explore.on) {
      const best = explore.live?.fen === fen ? explore.live.lines[0]?.move : undefined;
      return best ? [{ orig: best.slice(0, 2) as Key, dest: best.slice(2, 4) as Key, brush: 'blue' }] : [];
    }
    if (status === 'wrong' && tried) return [badge(tried.slice(2, 4), 'miss')];
    if (over && view === null && shownMove) return [badge(shownMove.to, 'best')];
    if (status === 'reply') return [badge(line[step - 1].to, 'best')];
    if (status !== 'solve' || !hint) return [];
    const m = line[step];
    return [hint === 1 ? { orig: m.from as Key, brush: 'green' } : { orig: m.from as Key, dest: m.to as Key, brush: 'green' }];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- shownMove follows fen
  }, [explore.on, explore.live, fen, status, tried, over, view, line, step, hint]);

  const look = (to: number) => over && !explore.on && to >= 0 && to <= n && setView(to === n && !tried ? null : to);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input:not([type=range])')) return;
      if (e.key === 'ArrowLeft') explore.on ? explore.back() : look(at - 1);
      else if (e.key === 'ArrowRight') look(at + 1);
      else if (e.key === 'Escape' && explore.on) explore.stop();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const left = Math.ceil((n - step) / 2);
  const found = Math.floor(step / 2);
  const title = {
    intro: 'Watch the last move',
    solve: found ? 'Good. What next?' : `${me} to move`,
    reply: 'Good move',
    wrong: 'That’s not it',
    showing: 'The solution',
    done: helped ? 'Puzzle finished' : 'Solved',
  }[status];

  return (
    <div className="review study">
      <div className="board-col">
        <div className="board-row">
          {/* The bar's place is kept free, so the board doesn't jump when it appears. */}
          {explore.on ? <EvalBar score={explore.live?.score} orientation={orientation} /> : <div className="evalbar off" />}
          <div className="board-wrap">
            <Board
              fen={fen}
              orientation={orientation}
              lastMove={shownMove && [shownMove.from, shownMove.to]}
              lastMoveColor={status === 'wrong' ? META.miss.color : undefined}
              shapes={shapes}
              movable={explore.on || status === 'solve'}
              onMove={onMove}
            />
          </div>
        </div>
      </div>

      <aside className="panel">
        <div className="panel-head">
          <button className="icon-btn" onClick={onBack} title="Back to puzzles" aria-label="Back to puzzles">
            <Icon name="back" size={22} />
          </button>
          <div className="panel-title">
            <div>{daily ? 'Daily puzzle' : 'Puzzle'}</div>
            <div className="muted small">{PUZZLE_LEVELS[puzzle.level].name}</div>
          </div>
        </div>

        <div className="panel-body puzzle-body">
          {explore.on ? (
            <ExplorePanel
              live={explore.live}
              fen={fen}
              line={explore.moves.map((m) => m.san)}
              onExit={explore.stop}
              exitLabel="Back to the puzzle"
              hint="Play any move. ← takes one back."
            />
          ) : (
            <div className={`coach lesson ${status === 'wrong' ? 'wrong' : over && !helped ? 'correct' : ''}`} role="status">
              <div className="coach-title">{title}</div>
              {status === 'solve' && (
                <div className="coach-text">
                  {missed ? `${missed} doesn’t work. Look for checks, captures and threats.` : `Find the best move for ${me}.`}
                  {found > 0 && left > 0 && ` ${left} ${left === 1 ? 'move' : 'moves'} to go.`}
                </div>
              )}
              {status === 'wrong' && <div className="coach-text">{missed} doesn’t work. Look for checks, captures and threats.</div>}
              {over && (
                <>
                  <dl className="themes">
                    {explainThemes(puzzle.themes).map(([name, text]) => (
                      <div key={name}>
                        <dt>{name}</dt>
                        <dd>{text}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="muted small">Puzzle rating {puzzle.rating}</div>
                </>
              )}
              <div className="coach-actions">
                {status === 'solve' && (
                  <>
                    {hint < 2 && (
                      <button
                        onClick={() => {
                          setHelped(true);
                          setHint(hint + 1);
                        }}
                      >
                        {hint === 0 ? 'Hint' : 'Show the move'}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setHelped(true);
                        setHint(0);
                        setStatus('showing');
                      }}
                    >
                      Show solution
                    </button>
                  </>
                )}
                {over && (
                  <>
                    <button className="primary" onClick={onNext} autoFocus>
                      {nextLabel}
                    </button>
                    {!new Chess(fen).isGameOver() && <button onClick={() => explore.start(fen)}>Look deeper</button>}
                  </>
                )}
              </div>
              {over && !helped && harder && inARow >= 5 && inARow % 5 === 0 && (
                <div className="coach-text">
                  {inARow} in a row without a mistake.{' '}
                  <button className="text-btn" onClick={harder.go}>
                    Try {harder.name}
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="solution" aria-label="Moves">
            {line.slice(0, step).map((m, i) => (
              <button key={i} className={`move ${i + 1 === at && !explore.on ? 'active' : ''}`} disabled={!over || explore.on} onClick={() => look(i + 1)}>
                {m.san}
              </button>
            ))}
          </div>
        </div>

        <div className="nav two">
          <button className="step main" onClick={() => (explore.on ? explore.back() : look(at - 1))} disabled={!over || (!explore.on && at === 0)} aria-label="Previous move" title="Previous (←)">
            <Icon name="prev" size={28} />
          </button>
          <button className="step main" onClick={() => look(at + 1)} disabled={!over || explore.on || at >= n} aria-label="Next move" title="Next (→)">
            <Icon name="next" size={28} />
          </button>
          <SoundControl />
        </div>
      </aside>
    </div>
  );
}
