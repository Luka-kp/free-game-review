export interface PgnLine {
  moves: string[];
  /** Comment after each move, keyed by ply (the first move is 1). */
  comments: Record<number, string>;
}
export function parseMoves(text: string): PgnLine;
export function parseLines(text: string): (PgnLine & { headers: Record<string, string> })[];
