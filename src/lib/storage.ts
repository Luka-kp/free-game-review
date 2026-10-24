// Small localStorage helpers. Storage can be unavailable (private mode,
// blocked site data), so every access is guarded and failures are ignored.
import type { PositionEval } from './review';

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or access error: caching is optional.
  }
}

// --- Analysis cache: keep the most recent reviews so reopening is instant ---

const INDEX_KEY = 'fgr:cache-index';
const MAX_CACHED = 40;

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function cacheKey(pgnMoves: string, depth: number) {
  return `fgr:eval:${depth}:${hash(pgnMoves)}`;
}

export function getCachedEvals(key: string): PositionEval[] | null {
  return load<PositionEval[] | null>(key, null);
}

export function setCachedEvals(key: string, evals: PositionEval[]) {
  const index = load<string[]>(INDEX_KEY, []).filter((k) => k !== key);
  index.unshift(key);
  for (const old of index.splice(MAX_CACHED)) {
    try {
      localStorage.removeItem(old);
    } catch {
      // ignore
    }
  }
  save(key, evals);
  save(INDEX_KEY, index);
}
