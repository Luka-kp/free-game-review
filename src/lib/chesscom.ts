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

/** GET from the API: through Rust in the app, with fetch in a browser. */
async function getText(url: string): Promise<{ status: number; body: string }> {
  if (isApp) {
    return invoke<{ status: number; body: string }>('chesscom_get', { url }).catch((e) => {
      throw asError(e);
    });
  }
  const res = await fetch(url).catch(() => {
    throw new Error('Could not reach chess.com. Check your internet connection.');
  });
  return { status: res.status, body: res.ok ? await res.text() : '' };
}

async function get<T>(url: string): Promise<{ status: number; data?: T }> {
  const res = await getText(url);
  return { status: res.status, data: res.status === 200 ? (JSON.parse(res.body) as T) : undefined };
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
  const games = res.data?.games.filter((g) => g.rules === 'chess' && g.pgn) ?? (await fetchMonthPgn(archiveUrl));
  if (!games) throw new Error(`chess.com returned ${res.status}.`);
  return games.sort((a, b) => b.end_time - a.end_time);
}

/** chess.com's month data sometimes fails for a player (lately the current
 *  month of very active accounts) while the same month as one PGN download
 *  still works. Rebuild the game list from that. */
async function fetchMonthPgn(archiveUrl: string): Promise<ChessComGame[] | null> {
  const res = await getText(`${archiveUrl}/pgn`).catch(() => null);
  if (!res || res.status !== 200) return null;
  return res.body
    .split(/\r?\n\r?\n(?=\[Event )/)
    .map(gameFromPgn)
    .filter((g): g is ChessComGame => g !== null);
}

function gameFromPgn(pgn: string): ChessComGame | null {
  const tag = (name: string) => new RegExp(`\\[${name} "([^"]*)"\\]`).exec(pgn)?.[1] ?? '';
  const url = tag('Link');
  if (!url || (tag('Variant') && tag('Variant') !== 'Standard')) return null;
  const tc = tag('TimeControl');
  const [base, inc = 0] = tc.split('+').map(Number);
  // chess.com's split, from the expected game length (40 moves).
  const length = base + 40 * inc;
  const timeClass = tc.includes('/') ? 'daily' : length < 180 ? 'bullet' : length < 600 ? 'blitz' : 'rapid';
  const result = tag('Result');
  const outcome = (side: '1-0' | '0-1') => (result === side ? 'win' : result === '1/2-1/2' ? 'agreed' : 'lose');
  const date = tag('EndDate') || tag('UTCDate');
  const time = (tag('EndTime') || tag('UTCTime')).split(' ')[0];
  const end = Date.parse(`${date.replace(/\./g, '-')}T${time || '00:00:00'}Z`);
  return {
    url,
    pgn: pgn.trim(),
    end_time: Number.isNaN(end) ? 0 : end / 1000,
    time_class: timeClass,
    time_control: tc,
    rated: true,
    rules: 'chess',
    white: { username: tag('White'), rating: Number(tag('WhiteElo')), result: outcome('1-0') },
    black: { username: tag('Black'), rating: Number(tag('BlackElo')), result: outcome('0-1') },
  };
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
