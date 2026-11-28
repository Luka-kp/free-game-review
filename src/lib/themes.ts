// Board colours and piece sets the user can pick in Settings. The choice is
// applied to the whole page (CSS variables for the squares, one injected
// stylesheet for the pieces), so the board and the captured pieces follow it.
import { load, save } from './storage';

export interface BoardTheme {
  id: string;
  name: string;
  light: string;
  dark: string;
}

export const BOARDS: BoardTheme[] = [
  { id: 'green', name: 'Green', light: '#ebecd0', dark: '#739552' },
  { id: 'brown', name: 'Brown', light: '#f0d9b5', dark: '#b58863' },
  { id: 'walnut', name: 'Walnut', light: '#e8c99b', dark: '#a66d4f' },
  { id: 'darkwood', name: 'Dark wood', light: '#c8a27a', dark: '#7a5232' },
  { id: 'sand', name: 'Sand', light: '#f3e6c9', dark: '#d4b07a' },
  { id: 'blue', name: 'Blue', light: '#dee3e6', dark: '#8ca2ad' },
  { id: 'ocean', name: 'Ocean', light: '#c9dcec', dark: '#5b84ad' },
  { id: 'ice', name: 'Ice', light: '#e7eef3', dark: '#a4bfd3' },
  { id: 'teal', name: 'Teal', light: '#d9ecea', dark: '#4f9a94' },
  { id: 'mint', name: 'Mint', light: '#e6f2e6', dark: '#8cc49c' },
  { id: 'olive', name: 'Olive', light: '#e5e6c6', dark: '#9a9d58' },
  { id: 'forest', name: 'Forest', light: '#d4dfc4', dark: '#4e6e3a' },
  { id: 'purple', name: 'Purple', light: '#efe6f6', dark: '#8f72b0' },
  { id: 'lavender', name: 'Lavender', light: '#ece4f5', dark: '#b49bd1' },
  { id: 'pink', name: 'Pink', light: '#f7e1e8', dark: '#e39ab3' },
  { id: 'cherry', name: 'Cherry', light: '#f3d9d9', dark: '#b85a5a' },
  { id: 'coral', name: 'Coral', light: '#f2e2d3', dark: '#d0866b' },
  { id: 'orange', name: 'Orange', light: '#fbe7c6', dark: '#e08d3c' },
  { id: 'grey', name: 'Grey', light: '#dcdcdc', dark: '#9a9a9a' },
  { id: 'slate', name: 'Slate', light: '#c7ccd1', dark: '#5f6b78' },
  { id: 'night', name: 'Night', light: '#8796a6', dark: '#3e4a5a' },
  { id: 'charcoal', name: 'Charcoal', light: '#a5a5a5', dark: '#4a4a4a' },
  { id: 'contrast', name: 'High contrast', light: '#ffffff', dark: '#5c5c5c' },
];

export interface PieceSet {
  id: string;
  name: string;
}

// Folders under public/pieces (credits in public/pieces/CREDITS.md); cburnett
// is chessground's built-in set.
export const PIECE_SETS: PieceSet[] = [
  { id: 'cburnett', name: 'Classic' },
  { id: 'merida', name: 'Merida' },
  { id: 'staunty', name: 'Staunty' },
  { id: 'california', name: 'California' },
  { id: 'cardinal', name: 'Cardinal' },
  { id: 'maestro', name: 'Maestro' },
  { id: 'tatiana', name: 'Tatiana' },
  { id: 'gioco', name: 'Gioco' },
  { id: 'fresca', name: 'Fresca' },
  { id: 'dubrovny', name: 'Dubrovny' },
  { id: 'icpieces', name: 'IC Pieces' },
  { id: 'cooke', name: 'Cooke' },
  { id: 'chessnut', name: 'Chessnut' },
  { id: 'mpchess', name: 'MP Chess' },
  { id: 'fantasy', name: 'Fantasy' },
  { id: 'celtic', name: 'Celtic' },
  { id: 'spatial', name: 'Spatial' },
  { id: 'papercut', name: 'Papercut' },
  { id: 'totoy', name: 'Totoy' },
  { id: 'rhosgfx', name: 'Rhos' },
  { id: 'anarcandy', name: 'Anarcandy' },
  { id: 'horsey', name: 'Horsey' },
  { id: 'shapes', name: 'Shapes' },
];

const ROLES = { pawn: 'P', knight: 'N', bishop: 'B', rook: 'R', queen: 'Q', king: 'K' } as const;

export const pieceUrl = (set: string, code: string) => `${import.meta.env.BASE_URL}pieces/${set}/${code}.svg`;

export function applyBoard(id: string) {
  const b = BOARDS.find((t) => t.id === id) ?? BOARDS[0];
  const root = document.documentElement.style;
  root.setProperty('--light-sq', b.light);
  root.setProperty('--dark-sq', b.dark);
}

export function applyPieces(id: string) {
  let style = document.getElementById('piece-set') as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement('style');
    style.id = 'piece-set';
    document.head.appendChild(style);
  }
  if (id === 'cburnett' || !PIECE_SETS.some((p) => p.id === id)) {
    style.textContent = '';
    return;
  }
  const rules: string[] = [];
  for (const [role, letter] of Object.entries(ROLES)) {
    for (const [color, c] of [
      ['white', 'w'],
      ['black', 'b'],
    ]) {
      rules.push(`html .cg-wrap piece.${role}.${color}{background-image:url('${pieceUrl(id, c + letter)}')}`);
    }
  }
  style.textContent = rules.join('\n');
}

export const boardTheme = () => load('fgr:board', 'green');
export const pieceSet = () => load('fgr:pieces', 'cburnett');

export function setBoardTheme(id: string) {
  save('fgr:board', id);
  applyBoard(id);
}

export function setPieceSet(id: string) {
  save('fgr:pieces', id);
  applyPieces(id);
}

/** Apply the saved choices; call once storage is loaded. */
export function applySavedTheme() {
  applyBoard(boardTheme());
  applyPieces(pieceSet());
}
