import { memo } from 'react';

const PIECE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' } as const;

/** A small picture of a position (no moves), in the user's board and piece style. */
export const MiniBoard = memo(function MiniBoard({ board, flipped = false }: { board: string; flipped?: boolean }) {
  let html = '';
  board
    .split(' ')[0]
    .split('/')
    .forEach((rank, y) => {
      let x = 0;
      for (const ch of rank) {
        if (/\d/.test(ch)) {
          x += Number(ch);
          continue;
        }
        const role = PIECE[ch.toLowerCase() as keyof typeof PIECE];
        const color = ch === ch.toLowerCase() ? 'black' : 'white';
        const [left, top] = flipped ? [7 - x, 7 - y] : [x, y];
        html += `<piece class="${role} ${color}" style="left:${left * 12.5}%;top:${top * 12.5}%"></piece>`;
        x++;
      }
    });
  // <piece> inside .cg-wrap is chessground's own markup, so its piece images apply.
  return <span className="mini cg-wrap" aria-hidden dangerouslySetInnerHTML={{ __html: html }} />;
});
