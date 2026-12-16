import { useEffect, useState } from 'react';
import type { Move } from 'chess.js';
import { enginesReady, liveEngine, type EngineLine, type Score } from './engine';
import { playUci, terminalEval } from './review';

export interface Live {
  fen: string;
  lines: EngineLine[];
  score?: Score;
}

/** The engine's top three lines for `fen`, updating as it thinks. Null = off. */
export function useLive(fen: string | null): Live | null {
  const [live, setLive] = useState<Live | null>(null);
  useEffect(() => {
    if (!fen) return setLive(null);
    const t = terminalEval(fen);
    if (t) return setLive({ fen, lines: [], score: t.score });
    let stop = false;
    setLive({ fen, lines: [] });
    void enginesReady.then(() => {
      if (stop) return;
      const engine = liveEngine();
      engine.cancelAll();
      void engine.analyze(fen, { depth: 22, multiPv: 3 }, (lines) => {
        if (!stop) setLive({ fen, lines, score: lines[0]?.score });
      });
    });
    return () => {
      if (!stop) void enginesReady.then(() => liveEngine().cancelAll());
      stop = true;
    };
  }, [fen]);
  return live;
}

/** Trying out moves from a position, with the engine watching. */
export function useExplore() {
  const [line, setLine] = useState<{ base: string; ucis: string[] } | null>(null);
  const moves: Move[] = [];
  let fen = line?.base ?? '';
  for (const u of line?.ucis ?? []) {
    const m = playUci(fen, u);
    if (!m) break;
    moves.push(m);
    fen = m.after;
  }
  const live = useLive(line ? fen : null);
  return {
    on: !!line,
    fen,
    moves,
    live,
    start: (base: string) => setLine({ base, ucis: [] }),
    stop: () => setLine(null),
    play: (uci: string) => setLine((l) => l && { ...l, ucis: [...l.ucis, uci] }),
    back: () => setLine((l) => l && { ...l, ucis: l.ucis.slice(0, -1) }),
  };
}
