import { useEffect, useRef } from 'react';
import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Key } from '@lichess-org/chessground/types';
import type { DrawShape } from '@lichess-org/chessground/draw';
import { Chess, type Square } from 'chess.js';

interface Props {
  fen: string;
  orientation: 'white' | 'black';
  lastMove?: [string, string];
  /** Tint for the last move's squares (a hex colour); yellow when unset. */
  lastMoveColor?: string;
  shapes: DrawShape[];
  movable?: boolean;
  /** Called when the user drags a legal move: UCI string, always promoting to a queen. */
  onMove: (uci: string) => void;
}

function legalDests(chess: Chess): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  for (const m of chess.moves({ verbose: true })) {
    const list = dests.get(m.from as Key) ?? [];
    list.push(m.to as Key);
    dests.set(m.from as Key, list);
  }
  return dests;
}

export function Board({ fen, orientation, lastMove, lastMoveColor, shapes, movable = true, onMove }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const fenRef = useRef(fen);
  fenRef.current = fen;

  useEffect(() => {
    api.current = Chessground(el.current!, {
      animation: { enabled: true, duration: 180 },
      highlight: { lastMove: true, check: true },
      movable: { free: false, showDests: true },
      premovable: { enabled: false },
      drawable: { enabled: true },
      events: {
        move: (from, to) => {
          const chess = new Chess(fenRef.current);
          const piece = chess.get(from as Square);
          const promo = piece?.type === 'p' && (to[1] === '8' || to[1] === '1') ? 'q' : '';
          onMoveRef.current(from + to + promo);
        },
      },
    });
    const ro = new ResizeObserver(() => api.current?.redrawAll());
    ro.observe(el.current!);
    // Chessground remembers where the board is on screen. Something beside it
    // may have moved it since (without resizing it), so look again on each press.
    const host = el.current!;
    const locate = () => api.current?.state.dom.bounds.clear();
    host.addEventListener('pointerdown', locate, true);
    return () => {
      host.removeEventListener('pointerdown', locate, true);
      ro.disconnect();
      api.current?.destroy();
    };
  }, []);

  useEffect(() => {
    const chess = new Chess(fen);
    const turn = chess.turn() === 'w' ? 'white' : 'black';
    api.current?.set({
      fen,
      orientation,
      turnColor: turn,
      check: chess.inCheck() ? turn : false,
      lastMove: lastMove as Key[] | undefined,
      movable: { color: movable && !chess.isGameOver() ? turn : undefined, dests: legalDests(chess) },
      drawable: { autoShapes: shapes },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- compare lastMove by value
  }, [fen, orientation, lastMove?.[0], lastMove?.[1], shapes, movable]);

  return (
    <div
      ref={el}
      className="cg-host"
      style={lastMoveColor ? ({ '--last-move': `${lastMoveColor}99` } as React.CSSProperties) : undefined}
    />
  );
}
