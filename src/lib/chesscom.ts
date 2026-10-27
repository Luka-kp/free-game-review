// chess.com's free Published-Data API (https://www.chess.com/news/view/published-data-api).
// Only finished games are available here.
import { asError, invoke, isApp } from './native';

export interface ChessComPlayer {
  username: string;
  rating: number;
  result: string; // "win", "checkmated", "resigned", "timeout", "agreed", ...
}

export interface ChessComGame {
  url: string;
  pgn: string;
  end_time: number;
  time_class: string; // bullet | blitz | rapid | daily
  time_control: string;
  rated: boolean;
  rules: string;
  white: ChessComPlayer;
  black: ChessComPlayer;
}

const API = 'https://api.chess.com/pub/player';

/** GET JSON from the API: through Rust in the app, with fetch in a browser. */
async function get<T>(url: string): Promise<{ status: number; data?: T }> {
  if (isApp) {
    const res = await invoke<{ status: number; body: string }>('chesscom_get', { url }).catch((e) => {
      throw asError(e);
    });
    return { status: res.status, data: res.status === 200 ? (JSON.parse(res.body) as T) : undefined };
  }
  const res = await fetch(url).catch(() => {
    throw new Error('Could not reach chess.com. Check your internet connection.');
  });
  return { status: res.status, data: res.ok ? ((await res.json()) as T) : undefined };
}

export async function fetchArchives(username: string): Promise<string[]> {
  const res = await get<{ archives: string[] }>(
    `${API}/${encodeURIComponent(username.trim().toLowerCase())}/games/archives`,
  );
  if (res.status === 404) throw new Error(`No chess.com player named "${username}".`);
  if (!res.data) throw new Error(`chess.com returned ${res.status}. Try again in a moment.`);
  return res.data.archives.slice().reverse(); // newest month first
}

export async function fetchMonth(archiveUrl: string): Promise<ChessComGame[]> {
  const res = await get<{ games: ChessComGame[] }>(archiveUrl);
  if (!res.data) throw new Error(`chess.com returned ${res.status}.`);
  const data = res.data;
  return data.games.filter((g) => g.rules === 'chess' && g.pgn).sort((a, b) => b.end_time - a.end_time);
}

/** The numeric id in a chess.com game link, e.g. chess.com/game/live/185817877524. */
export function gameIdFromLink(text: string): string | null {
  return /chess\.com\/.*?(?:live|daily)\/(?:game\/)?(\d{5,})/.exec(text)?.[1] ?? null;
}

/** Find a game by id among a player's recent games (the public API has no lookup by id). */
export async function findRecentGame(username: string, id: string, months = 3): Promise<ChessComGame | null> {
  const archives = (await fetchArchives(username)).slice(0, months);
  let lastError: unknown = null;
  let failed = 0;
  for (const url of archives) {
    // chess.com sometimes fails on a single month (lately the current one); look in the others.
    try {
      const game = (await fetchMonth(url)).find((g) => g.url.endsWith(`/${id}`));
      if (game) return game;
    } catch (e) {
      lastError = e;
      failed++;
    }
  }
  if (failed === archives.length && lastError) throw lastError;
  return null;
}

export function colorOf(game: ChessComGame, username: string): 'white' | 'black' {
  return game.black.username.toLowerCase() === username.toLowerCase() ? 'black' : 'white';
}

const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

export function resultFor(game: ChessComGame, username: string): 'win' | 'loss' | 'draw' {
  const me = game.white.username.toLowerCase() === username.toLowerCase() ? game.white : game.black;
  if (me.result === 'win') return 'win';
  return DRAWS.has(me.result) ? 'draw' : 'loss';
}
