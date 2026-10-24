// Opening book built by scripts/setup.mjs from the lichess opening list.
// Maps a position (first four FEN fields) to its opening name ('' = in book, unnamed).

let book: Record<string, string> | null = null;

export async function loadBook(): Promise<void> {
  if (book) return;
  const res = await fetch(`${import.meta.env.BASE_URL}book.json`);
  book = res.ok ? await res.json() : {};
}

const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

export function isBookPosition(fen: string): boolean {
  return !!book && key(fen) in book;
}

export function bookName(fen: string): string {
  return book?.[key(fen)] ?? '';
}
