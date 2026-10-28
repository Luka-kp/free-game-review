import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  colorOf,
  fetchArchives,
  fetchMonth,
  findRecentGame,
  gameIdFromLink,
  resultFor,
  type ChessComGame,
} from '../lib/chesscom';
import { CLASSIFICATIONS } from '../lib/review';
import { invoke, isApp } from '../lib/native';
import { load, save } from '../lib/storage';
import { Badge } from './Panels';
import { Icon, type IconName } from './Icon';

interface Props {
  summaries: Record<string, { w: number; b: number }>;
  error: string;
  onReview: (pgn: string, orientation: 'white' | 'black', url?: string) => void;
}

const TIME_CLASSES = ['all', 'bullet', 'blitz', 'rapid', 'daily'] as const;
const TIME_ICON: Record<string, IconName> = { bullet: 'bullet', blitz: 'blitz', rapid: 'rapid', daily: 'daily' };

function fmtTimeControl(tc: string): string {
  if (tc.includes('/')) return `${Math.round(Number(tc.split('/')[1]) / 86400)} day`;
  const [base, inc] = tc.split('+').map(Number);
  const mins = base >= 60 ? `${base / 60}` : `${base}s`;
  return inc ? `${mins}+${inc}` : `${mins} min`;
}

function fmtDate(seconds: number): string {
  const d = new Date(seconds * 1000);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(new Date()) - day(d)) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: days > 300 ? 'numeric' : undefined });
}

/** A chess.com game link from the browser button: freegamereview://review?game=<link>. */
function gameFromAppLink(url: string): string | null {
  try {
    return new URL(url).searchParams.get('game');
  } catch {
    return null;
  }
}

export function GamePicker({ summaries, error: pageError, onReview }: Props) {
  const [username, setUsername] = useState(() => load('fgr:username', ''));
  const [archives, setArchives] = useState<string[]>([]);
  const [monthsLoaded, setMonthsLoaded] = useState(0);
  const [games, setGames] = useState<ChessComGame[]>([]);
  const [loadedFor, setLoadedFor] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<(typeof TIME_CLASSES)[number]>('all');
  const [pgn, setPgn] = useState('');
  const [finding, setFinding] = useState(false);
  const usernameRef = useRef(username);
  usernameRef.current = loadedFor || username;

  /** Load months newest first. chess.com sometimes fails on a single month
   *  (lately the current one), so skip those rather than giving up. */
  const loadMonths = async (urls: string[], want: number) => {
    let found: ChessComGame[] = [];
    let i = 0;
    let failed = 0;
    while (i < urls.length && i < 4 && found.length < want) {
      try {
        found = found.concat(await fetchMonth(urls[i]));
      } catch {
        failed++;
      }
      i++;
    }
    return { found, used: i, allFailed: failed === i && i > 0 };
  };

  /** Load a player's games. A refresh keeps the list on screen while it
   *  reloads as many games as are showing, so new games appear at the top. */
  const loadGames = async (e?: React.FormEvent, refresh = false) => {
    e?.preventDefault();
    const u = (refresh ? loadedFor : username).trim();
    if (!u) return;
    setLoading(true);
    setRefreshing(refresh);
    setError('');
    if (!refresh) setGames([]);
    try {
      const months = await fetchArchives(u);
      save('fgr:username', u);
      const { found, used, allFailed } = await loadMonths(months, refresh ? Math.max(25, games.length) : 25);
      setArchives(months);
      setMonthsLoaded(used);
      setGames(found);
      setLoadedFor(u);
      lastLoaded.current = Date.now();
      if (allFailed) setError('chess.com isn’t sending games right now. Try again in a minute.');
      else if (found.length === 0) setError(`${u} has no finished standard chess games yet.`);
    } catch (err) {
      setError((err as Error).message || 'Could not reach chess.com.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };
  const refresh = () => void loadGames(undefined, true);

  // Coming back to the app (e.g. after playing on chess.com) refreshes the
  // list by itself, at most every two minutes.
  const lastLoaded = useRef(0);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState !== 'visible' || !lastLoaded.current) return;
      if (Date.now() - lastLoaded.current > 2 * 60 * 1000) refreshRef.current();
    };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('focus', onShow);
    return () => {
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('focus', onShow);
    };
  }, []);

  const loadOlder = async () => {
    if (monthsLoaded >= archives.length) return;
    setLoading(true);
    const { found, used } = await loadMonths(archives.slice(monthsLoaded), 1);
    setGames((g) => g.concat(found));
    setMonthsLoaded((m) => m + used);
    setLoading(false);
  };

  const reviewLink = async (link: string) => {
    const id = gameIdFromLink(link);
    const u = usernameRef.current.trim();
    if (!id) return setError('That doesn’t look like a chess.com game link.');
    if (!u) return setError('Enter your chess.com username first. Game links are looked up in your recent games.');
    setError('');
    setFinding(true);
    try {
      const game = await findRecentGame(u, id);
      if (game) onReview(game.pgn, colorOf(game, u), game.url);
      else setError(`That game isn’t in ${u}’s last 3 months of games.`);
    } catch (err) {
      setError((err as Error).message || 'Could not reach chess.com.');
    } finally {
      setFinding(false);
    }
  };

  useEffect(() => {
    // Opened from the browser button: ?game=<link> on the web, freegamereview://… in the app.
    const link = new URLSearchParams(location.search).get('game');
    if (link) {
      history.replaceState(null, '', location.pathname);
      void reviewLink(link);
    }
    if (username) void loadGames();
    if (!isApp) return;
    void invoke<string | null>('take_launch_url').then((url) => {
      const game = url && gameFromAppLink(url);
      if (game) void reviewLink(game);
    });
    const off = listen<string>('open-url', (e) => {
      const game = gameFromAppLink(e.payload);
      if (game) void reviewLink(game);
    });
    return () => void off.then((f) => f());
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
  const classes = TIME_CLASSES.filter((t) => t === 'all' || games.some((g) => g.time_class === t));
  const shownError = pageError || error;
  const canRefresh = !!loadedFor && loadedFor.toLowerCase() === username.trim().toLowerCase();

  return (
    <main className="home">
      {games.length === 0 && (
        <section className="welcome">
          <h1>See the brilliant moves and blunders in your games</h1>
          <p>
            Enter your chess.com username and pick a game. Stockfish checks every move right here on this device, and
            you get accuracy, move ratings and the best line, free.
          </p>
          <div className="badge-row" aria-hidden>
            {CLASSIFICATIONS.map((c) => (
              <Badge key={c} c={c} size={34} />
            ))}
          </div>
        </section>
      )}

      <form className="search" onSubmit={loadGames}>
        <input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="chess.com username"
          aria-label="chess.com username"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoFocus={!username}
        />
        <button className="primary" disabled={loading || !username.trim()}>
          {loading && !refreshing ? 'Loading…' : 'Load games'}
        </button>
        {canRefresh && (
          <button
            type="button"
            className={`refresh ${refreshing ? 'spinning' : ''}`}
            onClick={refresh}
            disabled={loading}
            title="Check chess.com for your newest games"
            aria-label="Refresh games"
          >
            <Icon name="refresh" />
            <span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
          </button>
        )}
      </form>

      {shownError && <div className="error">{shownError}</div>}

      {games.length > 0 && (
        <>
          <div className="games-head">
            <h2>{loadedFor}’s games</h2>
          </div>
          <div className="filters" role="tablist">
            {classes.map((t) => (
              <button key={t} className={filter === t ? 'on' : ''} onClick={() => setFilter(t)} role="tab">
                {t !== 'all' && <Icon name={TIME_ICON[t]} size={16} />}
                {t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
          <section className="games">
            {shown.length === 0 && <div className="empty">No {filter} games in these months.</div>}
            {shown.map((g) => {
              const myColor = g.black.username.toLowerCase() === me ? 'black' : 'white';
              const mine = myColor === 'white' ? g.white : g.black;
              const opp = myColor === 'white' ? g.black : g.white;
              const result = resultFor(g, me);
              const acc = summaries[g.url];
              const tc = (
                <span className="tc">
                  {TIME_ICON[g.time_class] && <Icon name={TIME_ICON[g.time_class]} size={15} />}
                  {fmtTimeControl(g.time_control)}
                </span>
              );
              return (
                <button key={g.url} className="game" onClick={() => onReview(g.pgn, myColor, g.url)}>
                  <span className={`result ${result}`} aria-label={result}>
                    {result === 'win' ? 'W' : result === 'loss' ? 'L' : '½'}
                  </span>
                  <span className="game-players">
                    <span className="game-player">
                      <span className={`player-color ${myColor[0]}`} />
                      <span className="name">{mine.username}</span>
                      <span className="rating">{mine.rating}</span>
                    </span>
                    <span className="game-player opp">
                      <span className={`player-color ${myColor === 'white' ? 'b' : 'w'}`} />
                      <span className="name">{opp.username}</span>
                      <span className="rating">{opp.rating}</span>
                    </span>
                    <span className="game-sub">
                      {tc}
                      <span>{fmtDate(g.end_time)}</span>
                    </span>
                  </span>
                  <span className="game-meta">
                    {tc}
                    <span>{fmtDate(g.end_time)}</span>
                  </span>
                  <span className="game-acc">
                    {acc ? (
                      <span className={`acc-chip ${myColor[0]}`} title="Your accuracy">
                        {(myColor === 'white' ? acc.w : acc.b).toFixed(1)}
                      </span>
                    ) : (
                      <span className="review-cta">Review</span>
                    )}
                  </span>
                </button>
              );
            })}
          </section>
          {monthsLoaded < archives.length && (
            <button className="more" onClick={loadOlder} disabled={loading}>
              {loading ? 'Loading…' : 'Load older games'}
            </button>
          )}
        </>
      )}

      <details className="paste">
        <summary>
          <Icon name="link" />
          Review a game link or PGN
        </summary>
        <div className="paste-body">
          <textarea
            value={pgn}
            onChange={(e) => setPgn(e.target.value)}
            placeholder={'https://www.chess.com/game/live/123456789\n\nor a full PGN:\n[Event "Live Chess"]\n1. e4 e5 2. Nf3 Nc6 ...'}
            rows={6}
            spellCheck={false}
          />
          <button className="primary" disabled={!pgn.trim() || finding} onClick={submitPaste}>
            {finding ? 'Finding game…' : 'Review game'}
          </button>
        </div>
      </details>

      <p className="footnote muted small">
        Only finished games are listed. Using an engine during a live game breaks chess.com’s fair-play rules, so review
        after you play.
      </p>
    </main>
  );
}
