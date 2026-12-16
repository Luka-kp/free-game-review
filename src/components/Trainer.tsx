import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Move } from 'chess.js';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Key } from '@lichess-org/chessground/types';
import { Board } from './Board';
import { Icon } from './Icon';
import { EvalBar, ExplorePanel, SoundControl } from './Panels';
import { useBack } from '../lib/back';
import { bookName, loadBook } from '../lib/book';
import { useExplore } from '../lib/explore';
import { boardBadge, META } from '../lib/icons';
import { recordPractice, type Opening, type Side, type Variation } from '../lib/library';
import { material, playUci } from '../lib/review';
import { play, playMove } from '../lib/sounds';

const START = new Chess().fen();
const REPLY_MS = 650;

interface Props {
  opening: Opening;
  variation: Variation;
  side: Side;
  /** Set when opened from a game review: how many moves of the line the game followed. */
  fromGame?: { followed: number };
  backLabel: string;
  onBack: () => void;
  onSide: (side: Side) => void;
  /** The variation to learn after this one, if there is one. */
  next?: Variation;
  onNext: () => void;
}

const uciOf = (m: Move) => m.from + m.to + (m.promotion ?? '');

/** One sentence on what the position at the end of a line is worth. */
function verdict(v: Variation): string {
  if (v.moves.at(-1)?.includes('#')) return `${v.moves.length % 2 ? 'White' : 'Black'} has given checkmate.`;
  if (v.score === undefined) return '';
  if (typeof v.score === 'string') {
    const n = Number(v.score.slice(1));
    return `${n > 0 ? 'White' : 'Black'} mates in ${Math.abs(n)} from here.`;
  }
  const cp = Math.abs(v.score);
  const who = v.score > 0 ? 'White' : 'Black';
  const num = `${v.score > 0 ? '+' : ''}${(v.score / 100).toFixed(1)}`;
  if (cp < 35) return `Stockfish calls it about equal (${num}).`;
  if (cp < 90) return `Stockfish gives ${who} a small edge (${num}).`;
  if (cp < 200) return `Stockfish prefers ${who} (${num}).`;
  return `Stockfish says ${who} is winning (${num}).`;
}

function materialNote(fen: string): string {
  const m = material(fen);
  const behind = m.w.lead ? 'Black' : m.b.lead ? 'White' : null;
  const by = m.w.lead || m.b.lead;
  if (!behind) return '';
  return `${behind} is ${by === 1 ? 'a pawn' : `${by} points of material`} down.`;
}

export function Trainer({ opening, variation, side, fromGame, backLabel, onBack, onSide, next, onNext }: Props) {
  useBack(onBack);
  // Learn: your move is shown with an arrow. Practice: from memory.
  const [stage, setStage] = useState<'learn' | 'practice'>('learn');
  const [ply, setPly] = useState(0);
  const [tried, setTried] = useState<{ uci: string; note: string } | null>(null);
  const [misses, setMisses] = useState(0); // on this move
  const [mistakes, setMistakes] = useState(0); // in this run
  const [hint, setHint] = useState(0); // 1 = which piece, 2 = the move
  // Replies come by themselves, except while the user is stepping back to read.
  const [auto, setAuto] = useState(true);
  const explore = useExplore();

  const moves = useMemo(() => {
    const chess = new Chess();
    return variation.moves.map((m) => chess.move(m));
  }, [variation]);
  const n = moves.length;
  const fenAt = (p: number) => (p === 0 ? START : moves[p - 1].after);
  const myTurn = ply < n && moves[ply].color === side;
  const done = ply === n;

  useEffect(() => void loadBook(), []);

  const restart = (to: 'learn' | 'practice') => {
    explore.stop();
    setStage(to);
    setPly(0);
    setTried(null);
    setMisses(0);
    setMistakes(0);
    setHint(0);
    setAuto(true);
  };
  // A different line, or the other side of the board: start over.
  const runKey = variation.id + side;
  const run = useRef(runKey);
  useEffect(() => {
    if (run.current === runKey) return;
    run.current = runKey;
    restart('learn');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the line changes
  }, [runKey]);

  // --- The other side's moves ------------------------------------------------------
  useEffect(() => {
    if (explore.on || done || myTurn || !auto) return;
    const t = setTimeout(() => setPly((p) => p + 1), ply === 0 ? 900 : REPLY_MS);
    return () => clearTimeout(t);
  }, [ply, done, myTurn, auto, explore.on, runKey, stage]);

  // --- Finished ----------------------------------------------------------------------
  const recorded = useRef(false);
  useEffect(() => {
    if (!done) {
      recorded.current = false;
      return;
    }
    if (stage !== 'practice' || recorded.current) return;
    recorded.current = true;
    recordPractice(variation.id, mistakes);
    play('correct', 0.25);
  }, [done, stage, mistakes, variation.id]);

  // --- Board ---------------------------------------------------------------------------
  const shownTry = tried ? playUci(fenAt(ply), tried.uci) : null;
  const fen = explore.on ? explore.fen : (shownTry?.after ?? fenAt(ply));
  const shownMove = explore.on ? (explore.moves.at(-1) ?? moves[n - 1]) : (shownTry ?? moves[ply - 1]);

  const prevFen = useRef(fen);
  useEffect(() => {
    if (prevFen.current !== fen && fen !== START && !(prevFen.current === shownTry?.after)) playMove(shownMove);
    prevFen.current = fen;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the position changes
  }, [fen]);

  const onMove = (uci: string) => {
    if (explore.on) return explore.play(uci);
    if (!myTurn || tried) return;
    setAuto(true);
    if (uci === uciOf(moves[ply])) {
      setMisses(0);
      setHint(0);
      setPly(ply + 1);
      return;
    }
    const m = playUci(fenAt(ply), uci);
    if (!m) return;
    const name = bookName(m.after).replace(/^[A-E]\d\d /, '');
    const note = name
      ? `${m.san} is playable too: that’s the ${name}. This line goes another way.`
      : `${m.san} isn’t the move in this line.`;
    setTried({ uci, note });
    play('wrong', 0.1);
    if (stage === 'practice' && misses === 0) setMistakes((x) => x + 1);
    setMisses((x) => x + 1);
    if (misses >= 1) setHint(2);
  };
  // The wrong move stays on the board for a moment, then goes back.
  const [lastNote, setLastNote] = useState('');
  useEffect(() => {
    if (!tried) return;
    setLastNote(tried.note);
    const t = setTimeout(() => setTried(null), 800);
    return () => clearTimeout(t);
  }, [tried]);
  useEffect(() => setLastNote(''), [ply, stage, runKey]);

  const showHint = () => {
    if (hint === 0 && misses === 0) setMistakes((x) => x + 1);
    setHint((h) => Math.min(2, h + 1));
  };

  const shapes = useMemo<DrawShape[]>(() => {
    if (explore.on) {
      const best = explore.live?.fen === fen ? explore.live.lines[0]?.move : undefined;
      return best ? [{ orig: best.slice(0, 2) as Key, dest: best.slice(2, 4) as Key, brush: 'blue' }] : [];
    }
    if (tried) return [{ orig: tried.uci.slice(2, 4) as Key, customSvg: { html: boardBadge('miss') } }];
    if (!myTurn) return [];
    const m = moves[ply];
    if (stage === 'learn' || hint === 2) return [{ orig: m.from as Key, dest: m.to as Key, brush: 'green' }];
    return hint === 1 ? [{ orig: m.from as Key, brush: 'green' }] : [];
  }, [explore.on, explore.live, fen, tried, myTurn, moves, ply, stage, hint]);

  // --- Stepping ----------------------------------------------------------------------------
  const step = (to: number) => {
    if (to < 0 || to > n) return;
    setAuto(false);
    setTried(null);
    setHint(0);
    setPly(to);
  };
  const canForward = stage === 'learn' || !myTurn;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('textarea, select, input:not([type=range])')) return;
      if (e.key === 'ArrowLeft') explore.on ? explore.back() : step(ply - 1);
      else if (e.key === 'ArrowRight' && !explore.on && canForward) step(ply + 1);
      else if (e.key === 'Escape' && explore.on) explore.stop();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const me = side === 'w' ? 'White' : 'Black';
  const them = side === 'w' ? 'Black' : 'White';
  const orientation = side === 'w' ? 'white' : 'black';
  const left = fromGame && fromGame.followed < n ? fromGame.followed : undefined;

  let title: string;
  let text = '';
  if (done) {
    if (stage === 'learn') {
      title = 'That’s the whole line';
      text = 'Now play it from memory.';
    } else {
      title = mistakes ? `Finished with ${mistakes} ${mistakes === 1 ? 'slip' : 'slips'}` : 'Perfect, from memory';
      text = mistakes ? 'Once more and it will stick.' : '';
    }
  } else if (myTurn) {
    title = stage === 'learn' ? `Play ${moves[ply].san}` : 'Your move';
    text = lastNote || (stage === 'learn' ? 'Follow the arrow on the board.' : `What does ${me} play here?`);
  } else {
    title = `${them} to move`;
    text = auto ? '' : `Press next to see ${them}’s reply.`;
  }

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
              lastMoveColor={tried ? META.miss.color : undefined}
              shapes={shapes}
              movable={explore.on || (myTurn && !tried)}
              onMove={onMove}
            />
          </div>
        </div>
      </div>

      <aside className="panel">
        <div className="panel-head">
          <button className="icon-btn" onClick={onBack} title={backLabel} aria-label={backLabel}>
            <Icon name="back" size={22} />
          </button>
          <div className="panel-title">
            <div>{opening.name}</div>
            <div className="muted small">{variation.title}</div>
          </div>
          <button
            className="side-btn"
            onClick={() => onSide(side === 'w' ? 'b' : 'w')}
            title={`Learn it as ${them}`}
            aria-label={`Playing ${me}. Switch to ${them}`}
          >
            <span className={`player-color ${side}`} />
            {me}
          </button>
        </div>

        <div className="tabs">
          <button className={stage === 'learn' ? 'on' : ''} onClick={() => restart('learn')}>
            Learn
          </button>
          <button className={stage === 'practice' ? 'on' : ''} onClick={() => restart('practice')}>
            Practice
          </button>
        </div>

        <div className="panel-body moves">
          {explore.on ? (
            <ExplorePanel
              live={explore.live}
              fen={fen}
              line={explore.moves.map((m) => m.san)}
              onExit={explore.stop}
              exitLabel="Back to the line"
              hint="Play any move. ← takes one back."
            />
          ) : (
            <>
              <div className={`coach lesson ${tried ? 'wrong' : done ? 'correct' : ''}`} role="status">
                <div className="coach-title">{title}</div>
                {text && <div className="coach-text">{text}</div>}
                {done && (
                  <div className="coach-text">
                    {[materialNote(fenAt(n)), verdict(variation)].filter(Boolean).join(' ')}
                    {variation.next.length > 0 && (
                      <>
                        {' '}
                        Likely next: <b>{variation.next.join(' ')}</b>
                      </>
                    )}
                  </div>
                )}
                {done && (
                  <div className="coach-actions">
                    {stage === 'learn' || mistakes > 0 ? (
                      <button className="primary" onClick={() => restart('practice')}>
                        {stage === 'learn' ? 'Practice it' : 'Try again'}
                      </button>
                    ) : (
                      next && (
                        <button className="primary" onClick={onNext}>
                          Next: {next.title}
                        </button>
                      )
                    )}
                    {!new Chess(fenAt(n)).isGameOver() && (
                      <button onClick={() => explore.start(fenAt(n))}>Play on with the engine</button>
                    )}
                  </div>
                )}
                {!done && myTurn && stage === 'practice' && hint < 2 && (
                  <div className="coach-actions">
                    <button onClick={showHint}>{hint === 0 ? 'Hint' : 'Show the move'}</button>
                  </div>
                )}
              </div>
              {variation.note && ply === 0 && <p className="lesson-note">{variation.note}</p>}
              {left !== undefined && ply === 0 && (
                <p className="lesson-note">
                  Your game followed this line for {Math.ceil(left / 2)} {Math.ceil(left / 2) === 1 ? 'move' : 'moves'}. The
                  mark in the list shows where it went another way.
                </p>
              )}
            </>
          )}
          <LessonMoves
            variation={variation}
            ply={ply}
            // In practice, what comes next stays hidden.
            until={stage === 'learn' ? n : ply}
            left={left}
            onSelect={(p) => {
              explore.stop();
              step(p);
            }}
          />
        </div>

        <div className="nav">
          <button className="step main" onClick={() => (explore.on ? explore.back() : step(ply - 1))} disabled={!explore.on && ply === 0} aria-label="Previous move" title="Previous (←)">
            <Icon name="prev" size={28} />
          </button>
          <button
            className="step main"
            onClick={() => step(ply + 1)}
            disabled={explore.on || done || !canForward}
            aria-label="Next move"
            title="Next (→)"
          >
            <Icon name="next" size={28} />
          </button>
          <button className="step" onClick={() => restart(stage)} aria-label="Start again" title="Start again">
            <Icon name="retry" size={22} />
          </button>
          <SoundControl />
        </div>
      </aside>
    </div>
  );
}

/** The line as text, one row per move, with the comments underneath. */
function LessonMoves({
  variation,
  ply,
  until,
  left,
  onSelect,
}: {
  variation: Variation;
  ply: number;
  until: number;
  left?: number;
  onSelect: (ply: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const b = box.current;
    const el = b?.querySelector<HTMLElement>('.move.active')?.closest<HTMLElement>('.lesson-row');
    if (!b) return;
    if (!el) b.scrollTop = 0;
    else if (el.offsetTop < b.scrollTop) b.scrollTop = el.offsetTop - 4;
    else if (el.offsetTop + el.offsetHeight > b.scrollTop + b.clientHeight)
      b.scrollTop = el.offsetTop + el.offsetHeight - b.clientHeight + 4;
  }, [ply]);

  const rows = [];
  for (let i = 0; i < until; i += 2) {
    const cell = (p: number) =>
      p <= until ? (
        <button className={`move ${p === ply ? 'active' : ''} ${p > ply ? 'ahead' : ''}`} onClick={() => onSelect(p)}>
          {variation.moves[p - 1]}
          {left !== undefined && p === left + 1 && <span className="left-here">you left here</span>}
        </button>
      ) : (
        <span />
      );
    // Comments appear once their move has been played.
    const notes = [i + 1, i + 2].filter((p) => p <= ply && variation.comments[p]);
    rows.push(
      <div className="lesson-row" key={i}>
        <div className="moverow">
          <span className="movenum">{i / 2 + 1}.</span>
          {cell(i + 1)}
          {i + 2 <= variation.moves.length ? cell(i + 2) : <span />}
        </div>
        {notes.map((p) => (
          <p key={p} className="move-note">
            <b>{variation.moves[p - 1]}</b> {variation.comments[p]}
          </p>
        ))}
      </div>,
    );
  }
  return (
    <div className="movelist lesson-moves" ref={box}>
      {rows}
    </div>
  );
}
