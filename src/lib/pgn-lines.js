// Reads opening lines written as PGN, with {comments} on the moves. Used by the
// app (importing shared openings) and by scripts/openings.mjs (data/community),
// so it stays plain JavaScript. Moves are not checked for legality here.

/** Splits text into games: a new one starts at a [Tag] line that follows moves. */
function splitGames(text) {
  const games = [];
  let headers = {};
  let body = [];
  const flush = () => {
    if (body.join('').trim()) games.push({ headers, body: body.join('\n') });
    headers = {};
    body = [];
  };
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const tag = /^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/.exec(raw);
    if (tag) {
      if (body.join('').trim()) flush();
      headers[tag[1]] = tag[2].replace(/\\(.)/g, '$1');
    } else body.push(raw);
  }
  flush();
  return games;
}

/** "1. e4 {Hi} e5 (1... c5) 2. Nf3 $1 *" → { moves: ['e4','e5','Nf3'], comments: { 1: 'Hi' } } */
export function parseMoves(text) {
  const moves = [];
  const comments = {};
  let depth = 0;
  for (const [tok] of text.matchAll(/\{[^}]*\}|;[^\n]*|[()]|[^\s(){};]+/g)) {
    if (tok === '(') depth++;
    else if (tok === ')') depth = Math.max(0, depth - 1);
    else if (depth) continue;
    else if (tok[0] === '{') {
      const c = tok
        .slice(1, -1)
        .replace(/\[%[^\]]*\]/g, '') // clock and arrow annotations
        .replace(/\s+/g, ' ')
        .trim();
      if (c && moves.length) comments[moves.length] = comments[moves.length] ? `${comments[moves.length]} ${c}` : c;
    } else if (tok[0] === ';' || tok[0] === '$' || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok)) continue;
    else {
      const san = tok.replace(/^\d+\.+/, '').replace(/[!?]+$/, '');
      if (san) moves.push(san);
    }
  }
  return { moves, comments };
}

/** Every game in the text as { headers, moves, comments }; comments are keyed by ply, from 1. */
export function parseLines(text) {
  return splitGames(text).map((g) => ({ headers: g.headers, ...parseMoves(g.body) }));
}
