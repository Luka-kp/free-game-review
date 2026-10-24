// chess.com's free Published-Data API (https://www.chess.com/news/view/published-data-api).
// Only finished games are available here.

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

export async function fetchArchives(username: string): Promise<string[]> {
  const res = await fetch(`${API}/${encodeURIComponent(username.trim().toLowerCase())}/games/archives`);
  if (res.status === 404) throw new Error(`No chess.com player named "${username}".`);
  if (!res.ok) throw new Error(`chess.com returned ${res.status}. Try again in a moment.`);
  const data = (await res.json()) as { archives: string[] };
  return data.archives.slice().reverse(); // newest month first
}

export async function fetchMonth(archiveUrl: string): Promise<ChessComGame[]> {
  const res = await fetch(archiveUrl);
  if (!res.ok) throw new Error(`chess.com returned ${res.status}.`);
  const data = (await res.json()) as { games: ChessComGame[] };
  return data.games.filter((g) => g.rules === 'chess' && g.pgn).sort((a, b) => b.end_time - a.end_time);
}

/** The numeric id in a chess.com game link, e.g. chess.com/game/live/185817877524. */
export function gameIdFromLink(text: string): string | null {
  return /chess\.com\/.*?(?:live|daily)\/(?:game\/)?(\d{5,})/.exec(text)?.[1] ?? null;
}

/** Find a game by id among a player's recent games (the public API has no lookup by id). */
export async function findRecentGame(username: string, id: string, months = 3): Promise<ChessComGame | null> {
  const archives = await fetchArchives(username);
  for (const url of archives.slice(0, months)) {
    const game = (await fetchMonth(url)).find((g) => g.url.endsWith(`/${id}`));
    if (game) return game;
  }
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
