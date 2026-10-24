import type { Classification } from './review';

interface Meta {
  label: string;
  color: string;
  glyph?: string; // text glyph, or…
  path?: string; // …a 24x24 icon path (Material Design icons, Apache 2.0)
}

export const META: Record<Classification, Meta> = {
  brilliant: { label: 'Brilliant', color: '#26c2a3', glyph: '!!' },
  great: { label: 'Great', color: '#749bbf', glyph: '!' },
  best: {
    label: 'Best',
    color: '#81b64c',
    path: 'M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z',
  },
  excellent: {
    label: 'Excellent',
    color: '#81b64c',
    path: 'M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z',
  },
  good: { label: 'Good', color: '#95b776', path: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z' },
  book: {
    label: 'Book',
    color: '#a88865',
    path: 'M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z',
  },
  forced: { label: 'Forced', color: '#97a1a6', path: 'M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z' },
  inaccuracy: { label: 'Inaccuracy', color: '#f7c631', glyph: '?!' },
  mistake: { label: 'Mistake', color: '#ffa459', glyph: '?' },
  miss: {
    label: 'Miss',
    color: '#ff7769',
    path: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  },
  blunder: { label: 'Blunder', color: '#fa412d', glyph: '??' },
};

/** SVG content for a badge drawn in a 24x24 box. */
export function badgeInner(c: Classification): string {
  const m = META[c];
  const body = m.path
    ? `<path transform="translate(5 5) scale(0.583)" fill="#fff" d="${m.path}"/>`
    : `<text x="12" y="16.6" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="${m.glyph!.length > 1 ? 12 : 14}" letter-spacing="-0.5" fill="#fff">${m.glyph}</text>`;
  return `<circle cx="12" cy="12" r="11.5" fill="${m.color}" stroke="rgba(0,0,0,.25)" stroke-width="1"/>${body}`;
}

export function badgeSvg(c: Classification, size = 18): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-label="${META[c].label}">${badgeInner(c)}</svg>`;
}

/** Badge for a chessground custom shape: the square spans 0..100 from its top-left corner. */
export function boardBadge(c: Classification): string {
  return `<g transform="translate(66 -12) scale(1.8)">${badgeInner(c)}</g>`;
}
