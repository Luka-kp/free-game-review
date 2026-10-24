import { useEffect, useState } from 'react';
import {
  colorOf,
  fetchArchives,
  fetchMonth,
  findRecentGame,
  gameIdFromLink,
  resultFor,
  type ChessComGame,
} from '../lib/chesscom';
import { load, save } from '../lib/storage';

export const DEPTHS = [
  { depth: 12, label: 'Fast' },
  { depth: 16, label: 'Standard' },
  { depth: 20, label: 'Deep' },
];

interface Props {
  depth: number;
  setDepth: (d: number) => void;
  summaries: Record<string, { w: number; b: number }>;
  onReview: (pgn: string, orientation: 'white' | 'black', url?: string) => void;
}

const TIME_CLASSES = ['all', 'bullet', 'blitz', 'rapid', 'daily'] as const;

function fmtTimeControl(tc: string): string {
  if (tc.includes('/')) return `${Math.round(Number(tc.split('/')[1]) / 86400)} day`;
  const [base, inc] = tc.split('+').map(Number);
  const mins = base >= 60 ? `${base / 60}` : `${base}s`;
  return inc ? `${mins}+${inc}` : `${mins} min`;
}

export function GamePicker({ depth, setDepth, summaries, onReview }: Props) {
  const [username, setUsername] = useState(() => load('fgr:username', ''));
  const [archives, setArchives] = useState<string[]>([]);
  const [monthsLoaded, setMonthsLoaded] = useState(0);
  const [games, setGames] = useState<ChessComGame[]>([]);
  const [loadedFor, setLoadedFor] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<(typeof TIME_CLASSES)[number]>('all');
  const [pgn, setPgn] = useState('');
  const [finding, setFinding] = useState(false);

  const loadGames = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const u = username.trim();
    if (!u) return;
    setLoading(true);
    setError('');
    setGames([]);
    try {
      const months = await fetchArchives(u);
      save('fgr:username', u);
      let found: ChessComGame[] = [];
      let i = 0;
      // Pull recent months until there's a decent list to pick from.
      while (i < months.length && i < 3 && found.length < 25) found = found.concat(await fetchMonth(months[i++]));
      setArchives(months);
      setMonthsLoaded(i);
      setGames(found);
      setLoadedFor(u);
      if (found.length === 0) setError('No finished standard-chess games found for this player.');
    } catch (err) {
      setError((err as Error).message || 'Could not reach chess.com.');
    } finally {
      setLoading(false);
    }
  };

  const loadOlder = async () => {
    if (monthsLoaded >= archives.length) return;
    setLoading(true);
    try {
      const more = await fetchMonth(archives[monthsLoaded]);
      setGames((g) => g.concat(more));
      setMonthsLoaded((m) => m + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const reviewLink = async (link: string) => {
    const id = gameIdFromLink(link);
    const u = (loadedFor || username).trim();
    if (!id) return setError('That doesn’t look like a chess.com game link.');
    if (!u) return setError('Enter your chess.com username first — game links are looked up in your recent games.');
    setError('');
    setFinding(true);
    try {
      const game = await findRecentGame(u, id);
      if (game) onReview(game.pgn, colorOf(game, u), game.url);
      else setError(`Couldn’t find that game in ${u}’s last 3 months of games.`);
    } catch (err) {
      setError((err as Error).message || 'Could not reach chess.com.');
    } finally {
      setFinding(false);
    }
  };

  useEffect(() => {
    // Opened from the browser extension: ?game=<chess.com game link>
    const link = new URLSearchParams(location.search).get('game');
    if (link) {
      history.replaceState(null, '', location.pathname);
      void reviewLink(link);
    }
    if (username) void loadGames();
    // Only on first load, for the remembered username.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitPaste = () => {
    const text = pgn.trim();
    if (!text.includes('[') && gameIdFromLink(text)) return void reviewLink(text);
    const blackName = /\[Black "([^"]+)"\]/.exec(text)?.[1]?.toLowerCase();
    onReview(text, me && blackName === me ? 'black' : 'white');
  };

  const shown = games.filter((g) => filter === 'all' || g.time_class === filter);
  const me = loadedFor.toLowerCase();

  return (
    <div className="home">
      <header className="hero">
        <h1>
          Free Game Review <span className="hero-badge">!!</span>
        </h1>
        <p className="muted">
          Brilliant moves, blunders, accuracy and the best line — computed on your own computer with Stockfish 19.
        </p>
      </header>

      <form className="search" onSubmit={loadGames}>
        <input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="chess.com username"
          spellCheck={false}
          autoFocus={!username}
        />
        <button className="primary" disabled={loading || !username.trim()}>
          {loading ? 'Loading…' : 'Load games'}
        </button>
        <select value={depth} onChange={(e) => setDepth(Number(e.target.value))} title="Analysis strength">
          {DEPTHS.map((d) => (
            <option key={d.depth} value={d.depth}>
              {d.label} (depth {d.depth})
            </option>
          ))}
        </select>
      </form>

      {error && <div className="error">{error}</div>}

      {games.length > 0 && (
        <section className="games">
          <div className="filters">
            {TIME_CLASSES.map((t) => (
              <button key={t} className={filter === t ? 'on' : ''} onClick={() => setFilter(t)}>
                {t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
          {shown.map((g) => {
            const myColor = g.black.username.toLowerCase() === me ? 'black' : 'white';
            const mine = myColor === 'white' ? g.white : g.black;
            const opp = myColor === 'white' ? g.black : g.white;
            const result = resultFor(g, me);
            const acc = summaries[g.url];
            return (
              <button key={g.url} className="game" onClick={() => onReview(g.pgn, myColor, g.url)}>
                <span className={`result ${result}`}>{result === 'win' ? 'W' : result === 'loss' ? 'L' : '½'}</span>
                <span className="game-players">
                  <span>
                    <span className={`player-color ${myColor[0]}`} /> {mine.username} <span className="muted">({mine.rating})</span>
                  </span>
                  <span>
                    <span className={`player-color ${myColor === 'white' ? 'b' : 'w'}`} /> {opp.username}{' '}
                    <span className="muted">({opp.rating})</span>
                  </span>
                </span>
                <span className="game-meta muted">
                  <span>
                    {g.time_class} · {fmtTimeControl(g.time_control)}
                  </span>
                  <span>{new Date(g.end_time * 1000).toLocaleDateString()}</span>
                </span>
                <span className="game-acc">
                  {acc ? (
                    <>
                      <b>{(myColor === 'white' ? acc.w : acc.b).toFixed(1)}</b>
                      <span className="muted small">accuracy</span>
                    </>
                  ) : (
                    <span className="review-cta">Review ›</span>
                  )}
                </span>
              </button>
            );
          })}
          {monthsLoaded < archives.length && (
            <button className="more" onClick={loadOlder} disabled={loading}>
              {loading ? 'Loading…' : 'Load older games'}
            </button>
          )}
        </section>
      )}

      <details className="paste">
        <summary>Or paste a game link or PGN</summary>
        <textarea
          value={pgn}
          onChange={(e) => setPgn(e.target.value)}
          placeholder={'https://www.chess.com/game/live/123456789\n\nor a full PGN:\n[Event "Live Chess"]\n1. e4 e5 2. Nf3 Nc6 ...'}
          rows={7}
        />
        <button className="primary" disabled={!pgn.trim() || finding} onClick={submitPaste}>
          {finding ? 'Finding game…' : 'Review'}
        </button>
      </details>

      <p className="footnote muted small">
        Only finished games are listed. Using an engine during a live game breaks chess.com’s fair-play rules — review
        after you play.
      </p>
    </div>
  );
}
