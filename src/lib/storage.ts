// What the app remembers: settings (username, strength, sound…) and analysed
// games. In the app they live in files the Rust side keeps in the app's data
// folder; in a plain browser, in localStorage. Settings are loaded once at
// startup (initStorage) so reading them stays synchronous.
import type { PositionEval } from './review';
import { invoke, isApp } from './native';

let settings: Record<string, unknown> | null = null;

export async function initStorage(): Promise<void> {
  if (!isApp) return;
  try {
    settings = await invoke<Record<string, unknown>>('store_load');
  } catch {
    settings = {};
  }
}

export function load<T>(key: string, fallback: T): T {
  if (settings) return key in settings ? (settings[key] as T) : fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown) {
  if (settings) {
    settings[key] = value;
    void invoke('store_set', { key, value }).catch(() => {});
    return;
  }
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or access error: remembering is optional.
  }
}

// --- Analysis cache: keep recent reviews so reopening is instant ---

const INDEX_KEY = 'fgr:cache-index';
const MAX_CACHED = 40; // browser only; the app keeps 200

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function cacheKey(pgnMoves: string, depth: number, engine: string) {
  return `fgr:eval:${engine}:${depth}:${hash(pgnMoves)}`;
}

export async function getCachedEvals(key: string): Promise<PositionEval[] | null> {
  if (isApp) return invoke<PositionEval[] | null>('cache_get', { key }).catch(() => null);
  return load<PositionEval[] | null>(key, null);
}

export function setCachedEvals(key: string, evals: PositionEval[]) {
  if (isApp) {
    void invoke('cache_set', { key, value: evals }).catch(() => {});
    return;
  }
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
