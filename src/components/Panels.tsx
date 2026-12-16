import { useEffect, useRef, useState } from 'react';
import type { Live } from '../lib/explore';
import type { Score } from '../lib/engine';
import {
  CLASSIFICATIONS,
  formatScore,
  uciToSan,
  whiteWinChance,
  type Classification,
  type GameReview,
  type ReviewedMove,
} from '../lib/review';
import { META, badgeSvg } from '../lib/icons';
import { play, setSoundEnabled, setSoundVolume, soundEnabled, soundVolume } from '../lib/sounds';
import { Icon } from './Icon';

export function Badge({ c, size = 18 }: { c: Classification; size?: number }) {
  return <span className="badge" dangerouslySetInnerHTML={{ __html: badgeSvg(c, size) }} />;
}

// --- Eval bar ----------------------------------------------------------------

export function EvalBar({ score, orientation }: { score?: Score; orientation: 'white' | 'black' }) {
  const white = score ? whiteWinChance(score) : 0.5;
  const whiteAhead = (score?.cp ?? 0) >= 0;
  const flipped = orientation === 'black';
  return (
    <div className={`evalbar ${flipped ? 'flipped' : ''}`}>
      <div className="evalbar-white" style={{ '--white': `${white * 100}%` } as React.CSSProperties} />
      {score && (
        <span className={`evalbar-label ${whiteAhead ? 'on-white' : 'on-black'}`}>
          {formatScore(score).replace(/^[+-]/, '')}
        </span>
      )}
    </div>
  );
}

// --- Eval graph ----------------------------------------------------------------

const GRAPH_MARKS: Classification[] = ['brilliant', 'great', 'miss', 'mistake', 'blunder'];

export function EvalGraph({
  review,
  ply,
  onSelect,
}: {
  review: GameReview;
  ply: number;
  onSelect: (ply: number) => void;
}) {
  const n = review.whiteWin.length - 1;
  const x = (i: number) => (n ? (i / n) * 1000 : 0);
  const y = (w: number) => (1 - w) * 100;
  const pts = review.whiteWin.map((w, i) => `${x(i).toFixed(1)},${y(w).toFixed(1)}`);
  const area = `M0,100 L${pts.join(' L')} L1000,100 Z`;

  const pick = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onSelect(Math.round(((e.clientX - r.left) / r.width) * n));
  };

  return (
    <div className="graph" onClick={pick} title="Click to jump to a move">
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
        <rect width="1000" height="100" className="graph-bg" />
        <path d={area} className="graph-white" />
        <line x1="0" x2="1000" y1="50" y2="50" className="graph-mid" />
        <line x1={x(ply)} x2={x(ply)} y1="0" y2="100" className="graph-cursor" />
      </svg>
      {review.moves
        .filter((m) => GRAPH_MARKS.includes(m.classification))
        .map((m) => (
          <span
            key={m.ply}
            className="graph-dot"
            style={{
              left: `${(m.ply / n) * 100}%`,
              top: `${y(review.whiteWin[m.ply])}%`,
              background: META[m.classification].color,
            }}
          />
        ))}
    </div>
  );
}

// --- Move list ---------------------------------------------------------------

export function MoveList({
  moves,
  ply,
  onSelect,
}: {
  moves: ReviewedMove[];
  ply: number;
  onSelect: (ply: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Scroll only the list (scrollIntoView would also move the page).
    const b = box.current;
    const el = b?.querySelector<HTMLElement>('.move.active');
    if (!b || !el) return;
    if (el.offsetTop < b.scrollTop) b.scrollTop = el.offsetTop - 4;
    else if (el.offsetTop + el.offsetHeight > b.scrollTop + b.clientHeight)
      b.scrollTop = el.offsetTop + el.offsetHeight - b.clientHeight + 4;
  }, [ply]);

  // Group into rows of (white, black). A game may start with Black to move.
  const rows: { num: number; w?: ReviewedMove; b?: ReviewedMove }[] = [];
  for (const m of moves) {
    const num = Number(m.move.before.split(' ')[5]);
    if (m.move.color === 'w' || rows.length === 0) rows.push({ num });
    rows[rows.length - 1][m.move.color] = m;
  }

  const cell = (m?: ReviewedMove) =>
    m ? (
      <button className={`move ${m.ply === ply ? 'active' : ''}`} onClick={() => onSelect(m.ply)}>
        <Badge c={m.classification} size={15} />
        <span>{m.move.san}</span>
      </button>
    ) : (
      <span className="move empty" />
    );

  return (
    <div className="movelist" ref={box}>
      {rows.map((r) => (
        <div className="moverow" key={r.num}>
          <span className="movenum">{r.num}.</span>
          {cell(r.w)}
          {cell(r.b)}
        </div>
      ))}
    </div>
  );
}

// --- Summary -------------------------------------------------------------------

/** Counts from 0 up to `target` on mount when `animate` is set (the report's
 *  reveal), unless reduced motion is on. Later changes to `animate` are ignored. */
function useCountUp(target: number, animate: boolean, ms = 900): number {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [play] = useState(animate && !reduced);
  const [value, setValue] = useState(play ? 0 : target);
  useEffect(() => {
    if (!play) return setValue(target);
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      setValue(target * (1 - Math.pow(1 - t, 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, play, ms]);
  return value;
}

export function Summary({
  review,
  white,
  black,
  animate = false,
  onJump,
}: {
  review: GameReview;
  white: string;
  black: string;
  animate?: boolean;
  onJump: (c: Classification, color: 'w' | 'b') => void;
}) {
  const rows = CLASSIFICATIONS.filter((c) => review.counts.w[c] + review.counts.b[c] > 0 || c !== 'forced');
  const accW = useCountUp(review.accuracy.w, animate);
  const accB = useCountUp(review.accuracy.b, animate);
  return (
    <div className="summary">
      <div className="acc-row">
        <div className="acc-player">
          <span className="acc-name">{white}</span>
          <span className="acc-value acc-white" aria-label={review.accuracy.w.toFixed(1)}>
            {accW.toFixed(1)}
          </span>
        </div>
        <span className="acc-label">Accuracy</span>
        <div className="acc-player">
          <span className="acc-name">{black}</span>
          <span className="acc-value acc-black" aria-label={review.accuracy.b.toFixed(1)}>
            {accB.toFixed(1)}
          </span>
        </div>
      </div>
      <table className="counts">
        <tbody>
          {rows.map((c) => (
            <tr key={c} style={{ color: META[c].color }}>
              <td>
                <button disabled={!review.counts.w[c]} onClick={() => onJump(c, 'w')}>
                  {review.counts.w[c]}
                </button>
              </td>
              <td className="counts-label">
                <Badge c={c} size={18} />
                <span>{META[c].label}</span>
              </td>
              <td>
                <button disabled={!review.counts.b[c]} onClick={() => onJump(c, 'b')}>
                  {review.counts.b[c]}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// --- Coach card ------------------------------------------------------------------

const VERDICT: Record<Classification, string> = {
  brilliant: 'is brilliant!',
  great: 'is a great move',
  best: 'is best',
  excellent: 'is excellent',
  good: 'is good',
  book: 'is a book move',
  forced: 'is forced',
  inaccuracy: 'is an inaccuracy',
  mistake: 'is a mistake',
  miss: 'is a miss',
  blunder: 'is a blunder',
};

function explain(m: ReviewedMove): string {
  switch (m.classification) {
    case 'brilliant':
      return 'A sacrifice that works — you gave up material and the position still holds up.';
    case 'great':
      return 'The only good move here. Every alternative was clearly worse.';
    case 'forced':
      return 'This was the only legal move.';
    case 'book':
      return 'A known opening move.';
    case 'miss':
      return 'There was a chance here (a winning capture, a mate, or a slip by your opponent to punish) and this move let it go.';
    case 'blunder':
      return 'This loses material or walks into a forced mate.';
    case 'best':
      return 'The engine’s top choice.';
    default:
      return '';
  }
}

export function CoachCard({ m, opening }: { m?: ReviewedMove; opening?: string }) {
  if (!m) {
    return (
      <div className="coach">
        <div className="coach-title">Start of the game</div>
        <div className="coach-text">Use ← → or click a move to step through. Drag pieces to try your own ideas.</div>
      </div>
    );
  }
  const c = m.classification;
  const showBest = m.best && !['best', 'book', 'forced', 'brilliant', 'great'].includes(c);
  return (
    <div className="coach" style={{ borderColor: META[c].color }}>
      <div className="coach-title">
        <Badge c={c} size={22} />
        <span>
          <b>{m.move.san}</b> {VERDICT[c]}
        </span>
        <span className={`coach-eval ${m.scoreAfter.cp >= 0 ? 'pos' : 'neg'}`}>{formatScore(m.scoreAfter)}</span>
      </div>
      {c === 'book' && opening && <div className="coach-text">{opening.replace(/^[A-E]\d\d /, '')}</div>}
      {explain(m) && <div className="coach-text">{explain(m)}</div>}
      {showBest && m.best && (
        <div className="coach-best">
          <Badge c="best" size={16} />
          <span>
            Best was <b>{m.best.san}</b> ({formatScore(m.best.score)})
          </span>
        </div>
      )}
      {showBest && m.best && m.best.pvSan.length > 1 && <div className="coach-line">{formatLine(m)}</div>}
    </div>
  );
}

function formatLine(m: ReviewedMove): string {
  const [num, side] = [Number(m.move.before.split(' ')[5]), m.move.color];
  return m
    .best!.pvSan.map((san, i) => {
      const white = (side === 'w') === (i % 2 === 0);
      const n = num + Math.floor((i + (side === 'b' ? 1 : 0)) / 2);
      if (white) return `${n}. ${san}`;
      return i === 0 ? `${n}… ${san}` : san;
    })
    .join(' ');
}

// --- Exploring with the live engine ---------------------------------------------------

export function ExplorePanel({
  live,
  fen,
  line,
  onExit,
  exitLabel = '← Back to game',
  hint = '← → step through the line · Esc exits',
}: {
  live: Live | null;
  fen: string;
  line: string[];
  onExit: () => void;
  exitLabel?: string;
  hint?: string;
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
        <button onClick={onExit}>{exitLabel}</button>
        <span className="muted small">{hint}</span>
      </div>
    </div>
  );
}

// --- Sound ---------------------------------------------------------------------------

/** Mute button plus volume slider; `compact` (phone top bar) is just the button. */
export function SoundControl({ compact = false }: { compact?: boolean }) {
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
