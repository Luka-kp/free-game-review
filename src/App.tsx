import { useRef, useState } from 'react';
import { GamePicker } from './components/GamePicker';
import { Review } from './components/Review';
import { EnginePool } from './lib/engine';
import { loadBook } from './lib/book';
import { buildReview, parsePgn, positionFens, terminalEval, type ParsedGame, type PositionEval } from './lib/review';
import { cacheKey, getCachedEvals, load, save, setCachedEvals } from './lib/storage';

type View =
  | { kind: 'home' }
  | { kind: 'analyzing'; game: ParsedGame; done: number; total: number; started: number }
  | { kind: 'review'; game: ParsedGame; evals: PositionEval[]; orientation: 'white' | 'black' };

let pool: EnginePool | null = null;
const getPool = () => (pool ??= new EnginePool());

export default function App() {
  const [depth, setDepthState] = useState(() => load('fgr:depth', 16));
  const [view, setView] = useState<View>({ kind: 'home' });
  const [error, setError] = useState('');
  const [summaries, setSummaries] = useState(() => load<Record<string, { w: number; b: number }>>('fgr:summaries', {}));
  const abort = useRef<AbortController | null>(null);

  const setDepth = (d: number) => {
    setDepthState(d);
    save('fgr:depth', d);
  };

  const startReview = async (pgn: string, orientation: 'white' | 'black', url?: string) => {
    setError('');
    let game: ParsedGame;
    try {
      game = parsePgn(pgn);
    } catch {
      setError('That PGN could not be read. Paste the full game text including the moves.');
      return;
    }
    if (game.moves.length === 0) {
      setError('That game has no moves to review.');
      return;
    }

    const fens = positionFens(game);
    const key = cacheKey(game.startFen + game.moves.map((m) => m.lan).join(' '), depth);
    const bookReady = loadBook();
    let evals = getCachedEvals(key);

    if (!evals) {
      const results: (PositionEval | null)[] = fens.map(terminalEval);
      const todo = results.flatMap((r, i) => (r ? [] : [i]));
      const ctrl = new AbortController();
      abort.current = ctrl;
      let done = 0;
      const started = Date.now();
      setView({ kind: 'analyzing', game, done, total: todo.length, started });
      await getPool().analyzeAll(
        todo.map((i) => fens[i]),
        { depth, multiPv: 2, movetime: depth * 400 },
        (j, lines) => {
          const trimmed = lines.map((l) => ({ ...l, pv: l.pv.slice(0, 12) }));
          results[todo[j]] = { score: trimmed[0]?.score ?? { cp: 0 }, lines: trimmed };
          setView({ kind: 'analyzing', game, done: ++done, total: todo.length, started });
        },
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;
      evals = results as PositionEval[];
      setCachedEvals(key, evals);
    }

    await bookReady;
    if (url) {
      const { accuracy } = buildReview(game, evals);
      const next = { ...summaries, [url]: accuracy };
      setSummaries(next);
      save('fgr:summaries', next);
    }
    setView({ kind: 'review', game, evals, orientation });
  };

  const cancel = () => {
    abort.current?.abort();
    setView({ kind: 'home' });
  };

  return (
    <div className="app">
      {/* Kept mounted so the game list survives a trip to the review screen. */}
      <div hidden={view.kind !== 'home'}>
        {error && <div className="error page-error">{error}</div>}
        <GamePicker depth={depth} setDepth={setDepth} summaries={summaries} onReview={startReview} />
      </div>

      {view.kind === 'analyzing' && <Analyzing view={view} onCancel={cancel} />}

      {view.kind === 'review' && (
        <Review
          key={view.game.startFen + view.game.moves.length + view.game.headers.Link}
          game={view.game}
          evals={view.evals}
          initialOrientation={view.orientation}
          onBack={() => setView({ kind: 'home' })}
        />
      )}
    </div>
  );
}

function Analyzing({ view, onCancel }: { view: Extract<View, { kind: 'analyzing' }>; onCancel: () => void }) {
  const { game, done, total, started } = view;
  const pct = total ? done / total : 1;
  const elapsed = (Date.now() - started) / 1000;
  const eta = done > 2 ? Math.round((elapsed / done) * (total - done)) : null;
  return (
    <div className="analyzing">
      <div className="analyzing-card">
        <div className="analyzing-title">
          {game.headers.White} vs {game.headers.Black}
        </div>
        <div className="muted small">
          Stockfish is checking every move ({getPool().size} engines in parallel)…
        </div>
        <div className="progress">
          <div className="progress-fill" style={{ width: `${pct * 100}%` }} />
        </div>
        <div className="analyzing-meta muted small">
          <span>
            {done} / {total} positions
          </span>
          <span>{eta !== null ? `~${eta}s left` : ''}</span>
        </div>
        <button onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
