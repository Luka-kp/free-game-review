import { useCallback, useRef, useState } from 'react';
import { GamePicker } from './components/GamePicker';
import { Openings } from './components/Openings';
import { Puzzles } from './components/Puzzles';
import { Review } from './components/Review';
import { Settings } from './components/Settings';
import { UpdateNotice } from './components/UpdateNotice';
import { Icon, type IconName } from './components/Icon';
import { analysisPool, engineKind, engineName, enginesReady } from './lib/engine';
import { loadBook } from './lib/book';
import { buildReview, parsePgn, positionFens, terminalEval, type ParsedGame, type PositionEval } from './lib/review';
import { cacheKey, getCachedEvals, load, save, setCachedEvals } from './lib/storage';
import { isAndroid } from './lib/native';

type View =
  | { kind: 'home' }
  | { kind: 'analyzing'; game: ParsedGame; done: number; total: number; started: number }
  | { kind: 'review'; game: ParsedGame; evals: PositionEval[]; orientation: 'white' | 'black' };

type Tab = 'games' | 'openings' | 'puzzles';
const TABS: { id: Tab; name: string; icon: IconName }[] = [
  { id: 'games', name: 'Games', icon: 'games' },
  { id: 'openings', name: 'Openings', icon: 'book' },
  { id: 'puzzles', name: 'Puzzles', icon: 'puzzle' },
];

export default function App() {
  const [depth, setDepthState] = useState(() => load('fgr:depth', isAndroid ? 14 : 16));
  const [view, setView] = useState<View>({ kind: 'home' });
  const [error, setError] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [summaries, setSummaries] = useState(() => load<Record<string, { w: number; b: number }>>('fgr:summaries', {}));
  const abort = useRef<AbortController | null>(null);
  const [tab, setTabState] = useState<Tab>('games');
  // A lesson or puzzle is on: it uses the whole window, like a review does.
  const [fullScreen, setFullScreen] = useState(false);
  // Counts presses on the tab that is already open, which lead back to its first page.
  const [reset, setReset] = useState(0);
  const onFullScreen = useCallback((on: boolean) => setFullScreen(on), []);

  const setTab = (t: Tab) => {
    if (t === tab) setReset((n) => n + 1);
    setTabState(t);
    window.scrollTo(0, 0);
  };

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
      setError('That PGN couldn’t be read. Paste the whole game text, including the moves.');
      return;
    }
    if (game.moves.length === 0) {
      setError('That game has no moves to review.');
      return;
    }

    const fens = positionFens(game);
    const bookReady = loadBook();
    await enginesReady;
    const key = cacheKey(game.startFen + game.moves.map((m) => m.lan).join(' '), depth, engineKind());
    let evals = await getCachedEvals(key);

    if (!evals) {
      const results: (PositionEval | null)[] = fens.map(terminalEval);
      const todo = results.flatMap((r, i) => (r ? [] : [i]));
      const ctrl = new AbortController();
      abort.current = ctrl;
      let done = 0;
      const started = Date.now();
      setView({ kind: 'analyzing', game, done, total: todo.length, started });
      try {
        await analysisPool().analyzeAll(
          todo.map((i) => fens[i]),
          { depth, multiPv: 2, movetime: depth * 400 },
          (j, lines) => {
            const trimmed = lines.map((l) => ({ ...l, pv: l.pv.slice(0, 12) }));
            results[todo[j]] = { score: trimmed[0]?.score ?? { cp: 0 }, lines: trimmed };
            setView({ kind: 'analyzing', game, done: ++done, total: todo.length, started });
          },
          ctrl.signal,
        );
      } catch (e) {
        setView({ kind: 'home' });
        setError((e as Error).message);
        return;
      }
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
        <header className="topbar" hidden={fullScreen}>
          <div className="brand">
            <span className="brand-mark" aria-hidden>
              !!
            </span>
            <span className="brand-name">Free Game Review</span>
          </div>
          <nav className="main-tabs" aria-label="Main">
            {TABS.map((t) => (
              <button key={t.id} className={tab === t.id ? 'on' : ''} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
                <Icon name={t.icon} size={20} />
                {t.name}
              </button>
            ))}
          </nav>
          <span className="spacer" />
          <button className="icon-btn" onClick={() => setSettingsOpen(true)} title="Settings" aria-label="Settings">
            <Icon name="settings" size={22} />
          </button>
        </header>
        <div hidden={tab !== 'games'}>
          <GamePicker summaries={summaries} error={error} onReview={startReview} />
        </div>
        {/* Only the open tab is mounted: its screens listen to the keyboard and the back button. */}
        {view.kind === 'home' && tab === 'openings' && <Openings onFullScreen={onFullScreen} reset={reset} />}
        {view.kind === 'home' && tab === 'puzzles' && <Puzzles onFullScreen={onFullScreen} reset={reset} />}
      </div>

      {view.kind === 'analyzing' && <Analyzing view={view} depth={depth} onCancel={cancel} />}

      {view.kind === 'review' && (
        <Review
          key={view.game.startFen + view.game.moves.length + view.game.headers.Link}
          game={view.game}
          evals={view.evals}
          initialOrientation={view.orientation}
          onBack={() => setView({ kind: 'home' })}
        />
      )}

      {settingsOpen && <Settings depth={depth} setDepth={setDepth} onClose={() => setSettingsOpen(false)} />}
      <UpdateNotice />
    </div>
  );
}

const STRENGTH: Record<number, string> = { 12: 'Fast', 14: 'Balanced', 16: 'Standard', 20: 'Deep' };

function Analyzing({
  view,
  depth,
  onCancel,
}: {
  view: Extract<View, { kind: 'analyzing' }>;
  depth: number;
  onCancel: () => void;
}) {
  const { game, done, total, started } = view;
  const pct = total ? done / total : 1;
  const elapsed = (Date.now() - started) / 1000;
  const eta = done > 2 ? Math.round((elapsed / done) * (total - done)) : null;
  const engines = analysisPool().size;
  return (
    <div className="analyzing">
      <div className="analyzing-card" role="status">
        <div className="analyzing-title">
          {game.headers.White || 'White'} vs {game.headers.Black || 'Black'}
        </div>
        <div className="muted small">
          {engineName()} is checking every move on {engines} {engines === 1 ? 'core' : 'cores'} (
          {STRENGTH[depth] ?? `depth ${depth}`} strength).
        </div>
        <div className="progress" aria-hidden>
          <div className="progress-fill" style={{ width: `${pct * 100}%` }} />
        </div>
        <div className="analyzing-meta muted small">
          <span>
            {done} of {total} positions
          </span>
          <span>{eta !== null ? `about ${eta} s left` : ''}</span>
        </div>
        <button onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
