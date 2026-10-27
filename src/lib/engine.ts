// Stockfish for the review. In the app, the bundled native engine runs through
// Rust (all CPU cores, full-strength network). In a plain browser, or if the
// native one can't start, the WebAssembly build runs in Web Workers instead.
import { Channel, asError, invoke, isApp } from './native';

/** Engine score from White's point of view. For mates, `cp` is ±100000 so
 *  sorting and sign checks still work; `mate` 0 means the position is mate. */
export interface Score {
  cp: number;
  mate?: number;
}

export interface EngineLine {
  move: string; // UCI, e.g. "e2e4"
  pv: string[];
  score: Score;
  depth: number;
}

export interface SearchOptions {
  depth: number;
  multiPv: number;
  movetime?: number; // ms cap so a single position can't stall the review
}

/** One engine for live analysis. Callers cancel before starting a new search. */
export interface LiveEngine {
  analyze(fen: string, opts: SearchOptions, onUpdate?: (lines: EngineLine[]) => void): Promise<EngineLine[] | null>;
  cancelAll(): void;
}

/** Engines that analyse many independent positions in parallel. */
export interface AnalysisPool {
  readonly size: number;
  analyzeAll(
    fens: string[],
    opts: SearchOptions,
    onResult: (index: number, lines: EngineLine[]) => void,
    signal?: AbortSignal,
  ): Promise<void>;
}

// --- Choosing an engine -------------------------------------------------------

interface NativeInfo {
  native: boolean;
  name: string;
  workers: number;
}

let native: NativeInfo | null = null;
let pool: AnalysisPool | null = null;
let live: LiveEngine | null = null;

/** Starts the native engine in the app; resolves once the choice is made. */
export const enginesReady: Promise<void> = (async () => {
  if (!isApp) return;
  try {
    const info = await invoke<NativeInfo>('engine_info');
    if (info.native) native = info;
  } catch {
    // Fall back to WebAssembly.
  }
})();

/** Which engine is in use, e.g. for the cache key and the analysing screen. */
export function engineKind(): 'native' | 'web' {
  return native ? 'native' : 'web';
}

export function engineName(): string {
  return native?.name.replace(/ by .*$/, '') || 'Stockfish 19 lite';
}

/** The review pool. Call after `enginesReady`. */
export function analysisPool(): AnalysisPool {
  return (pool ??= native ? new NativePool(native.workers) : new EnginePool());
}

/** The live-analysis engine. Call after `enginesReady` (any review screen is). */
export function liveEngine(): LiveEngine {
  return (live ??= native ? new NativeLive() : new Engine(32));
}

// --- Native engine (Rust side: src-tauri/src/engine.rs) --------------------------

type BatchEvent = { kind: 'result'; index: number; lines: EngineLine[] } | { kind: 'done' };
type LiveEvent = { kind: 'info'; id: number; lines: EngineLine[] } | { kind: 'done'; id: number; lines: EngineLine[] | null };

let batchSeq = 0;

class NativePool implements AnalysisPool {
  constructor(readonly size: number) {}

  async analyzeAll(
    fens: string[],
    opts: SearchOptions,
    onResult: (index: number, lines: EngineLine[]) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const id = ++batchSeq;
    const onAbort = () => void invoke('engine_batch_cancel', { id }).catch(() => {});
    signal?.addEventListener('abort', onAbort);
    try {
      await new Promise<void>((resolve, reject) => {
        const channel = new Channel<BatchEvent>();
        channel.onmessage = (e) => {
          if (e.kind === 'done') resolve();
          else if (!signal?.aborted) onResult(e.index, e.lines);
        };
        invoke('engine_batch', { id, fens, opts, onEvent: channel }).catch((err) => reject(asError(err)));
      });
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }
}

class NativeLive implements LiveEngine {
  // Ids only ever grow, even across a page reload, so Rust can tell which request is newest.
  private seq = Date.now();
  private pending: ((lines: EngineLine[] | null) => void) | null = null;

  analyze(fen: string, opts: SearchOptions, onUpdate?: (lines: EngineLine[]) => void) {
    this.settle(null);
    const id = ++this.seq;
    return new Promise<EngineLine[] | null>((resolve) => {
      this.pending = resolve;
      const channel = new Channel<LiveEvent>();
      channel.onmessage = (e) => {
        if (e.id !== this.seq) return; // replaced by a newer search
        if (e.kind === 'info') onUpdate?.(e.lines);
        else this.settle(e.lines);
      };
      invoke('engine_live', { id, fen, opts, onEvent: channel }).catch(() => {
        if (id === this.seq) this.settle(null);
      });
    });
  }

  cancelAll() {
    if (!this.pending) return;
    this.seq++;
    this.settle(null);
    void invoke('engine_live_stop', { id: this.seq }).catch(() => {});
  }

  private settle(lines: EngineLine[] | null) {
    const resolve = this.pending;
    this.pending = null;
    resolve?.(lines);
  }
}

// --- WebAssembly engine ---------------------------------------------------------

const ENGINE_URL = `${import.meta.env.BASE_URL}engine/stockfish.js`;

interface Job {
  fen: string;
  opts: SearchOptions;
  onUpdate?: (lines: EngineLine[]) => void;
  resolve: (lines: EngineLine[] | null) => void;
}

export class Engine implements LiveEngine {
  private worker: Worker;
  private ready: Promise<void>;
  private waiters: { token: string; resolve: () => void }[] = [];
  private queue: Job[] = [];
  private current: (Job & { lines: Map<number, EngineLine>; cancelled?: boolean }) | null = null;
  private multiPv = 1;

  constructor(hashMb = 16) {
    this.worker = new Worker(ENGINE_URL);
    this.worker.onmessage = (e) => this.onLine(String(e.data));
    this.ready = (async () => {
      this.send('uci');
      await this.waitFor('uciok');
      this.send(`setoption name Hash value ${hashMb}`);
      this.send('isready');
      await this.waitFor('readyok');
    })();
  }

  /** Queue a search. Resolves with the final lines, or null if cancelled. */
  analyze(fen: string, opts: SearchOptions, onUpdate?: (lines: EngineLine[]) => void): Promise<EngineLine[] | null> {
    return new Promise((resolve) => {
      this.queue.push({ fen, opts, onUpdate, resolve });
      void this.pump();
    });
  }

  /** Drop queued searches and stop the running one. */
  cancelAll() {
    for (const job of this.queue.splice(0)) job.resolve(null);
    if (this.current) {
      this.current.cancelled = true;
      this.send('stop');
    }
  }

  terminate() {
    this.cancelAll();
    this.worker.terminate();
  }

  private async pump(): Promise<void> {
    if (this.current || this.queue.length === 0) return;
    const job = this.queue.shift()!;
    const current: NonNullable<Engine['current']> = { ...job, lines: new Map() };
    this.current = current;
    await this.ready;
    if (current.cancelled) {
      this.current = null;
      job.resolve(null);
      return this.pump();
    }
    if (job.opts.multiPv !== this.multiPv) {
      this.multiPv = job.opts.multiPv;
      this.send(`setoption name MultiPV value ${this.multiPv}`);
    }
    this.send(`position fen ${job.fen}`);
    const cap = job.opts.movetime ? ` movetime ${job.opts.movetime}` : '';
    this.send(`go depth ${job.opts.depth}${cap}`);
  }

  private send(cmd: string) {
    this.worker.postMessage(cmd);
  }

  private waitFor(token: string) {
    return new Promise<void>((resolve) => this.waiters.push({ token, resolve }));
  }

  private onLine(line: string) {
    const waiter = this.waiters.find((w) => line.startsWith(w.token));
    if (waiter) {
      this.waiters.splice(this.waiters.indexOf(waiter), 1);
      waiter.resolve();
      return;
    }
    const job = this.current;
    if (!job) return;
    if (line.startsWith('info') && line.includes(' pv ')) {
      const parsed = parseInfo(line, job.fen);
      if (!parsed) return;
      job.lines.set(parsed.multipv, parsed.line);
      if (!job.cancelled) job.onUpdate?.(sortedLines(job.lines));
    } else if (line.startsWith('bestmove')) {
      this.current = null;
      job.resolve(job.cancelled ? null : sortedLines(job.lines));
      void this.pump();
    }
  }
}

function sortedLines(lines: Map<number, EngineLine>): EngineLine[] {
  return [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l);
}

function parseInfo(line: string, fen: string): { multipv: number; line: EngineLine } | null {
  const t = line.split(' ');
  let depth = 0;
  let multipv = 1;
  let score: Score | null = null;
  let pv: string[] = [];
  const whiteToMove = fen.split(' ')[1] === 'w';
  for (let i = 0; i < t.length; i++) {
    switch (t[i]) {
      case 'depth':
        depth = Number(t[++i]);
        break;
      case 'multipv':
        multipv = Number(t[++i]);
        break;
      case 'score': {
        const kind = t[++i];
        const v = Number(t[++i]) * (whiteToMove ? 1 : -1);
        // Bounded scores are interim guesses; skip them.
        if (t[i + 1] === 'lowerbound' || t[i + 1] === 'upperbound') return null;
        score = kind === 'mate' ? { cp: (v > 0 ? 1 : -1) * 100000, mate: v } : { cp: v };
        break;
      }
      case 'pv':
        pv = t.slice(i + 1);
        i = t.length;
        break;
    }
  }
  if (!score || pv.length === 0) return null;
  return { multipv, line: { move: pv[0], pv, score, depth } };
}

/** WebAssembly engines in parallel Web Workers. */
export class EnginePool implements AnalysisPool {
  readonly size: number;
  private engines: Engine[] = [];

  constructor(size = defaultPoolSize()) {
    this.size = size;
  }

  async analyzeAll(
    fens: string[],
    opts: SearchOptions,
    onResult: (index: number, lines: EngineLine[]) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    while (this.engines.length < this.size) this.engines.push(new Engine(16));
    let next = 0;
    const onAbort = () => this.engines.forEach((e) => e.cancelAll());
    signal?.addEventListener('abort', onAbort);
    try {
      await Promise.all(
        this.engines.map(async (engine) => {
          while (next < fens.length && !signal?.aborted) {
            const i = next++;
            const lines = await engine.analyze(fens[i], opts);
            if (lines && !signal?.aborted) onResult(i, lines);
          }
        }),
      );
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }
}

function defaultPoolSize() {
  const cores = navigator.hardwareConcurrency || 2;
  return Math.max(1, Math.min(4, cores - 1));
}
