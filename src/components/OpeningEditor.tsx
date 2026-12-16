import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Move } from 'chess.js';
import { Board } from './Board';
import { Icon } from './Icon';
import { useBack } from '../lib/back';
import { bookName, loadBook } from '../lib/book';
import { LEVELS, newId, openings, saveOwnLine, type Level, type OwnLine, type Side } from '../lib/library';
import { playUci } from '../lib/review';
import { playMove } from '../lib/sounds';

const START = new Chess().fen();

/** Play the moves, name them, save: how people add an opening the app doesn't have. */
export function OpeningEditor({
  initial,
  onBack,
  onSaved,
}: {
  /** An existing line to edit, or a start (opening name, side) for a new one. */
  initial: Partial<OwnLine>;
  onBack: () => void;
  onSaved: (line: OwnLine) => void;
}) {
  useBack(onBack);
  const [moves, setMoves] = useState<Move[]>(() => {
    const chess = new Chess();
    return (initial.moves ?? []).map((m) => chess.move(m));
  });
  const [ply, setPly] = useState(moves.length);
  const [comments, setComments] = useState<Record<number, string>>(initial.comments ?? {});
  const [opening, setOpening] = useState(initial.opening ?? '');
  const [title, setTitle] = useState(initial.title ?? '');
  const [side, setSide] = useState<Side>(initial.side ?? 'w');
  const [level, setLevel] = useState<Level>(initial.level ?? 1);
  const [note, setNote] = useState(initial.note ?? '');
  const [bookReady, setBookReady] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => void loadBook().then(() => setBookReady(true)), []);

  const names = useMemo(() => [...new Set(openings().map((o) => o.name))].sort(), []);
  const fen = ply ? moves[ply - 1].after : START;
  const last = moves[ply - 1];

  const prevFen = useRef(fen);
  useEffect(() => {
    if (prevFen.current !== fen && fen !== START) playMove(last);
    prevFen.current = fen;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the position changes
  }, [fen]);

  // What lichess calls the deepest named position on the way here.
  const known = useMemo(() => {
    if (!bookReady) return '';
    return (
      moves
        .slice(0, ply)
        .map((m) => bookName(m.after))
        .filter(Boolean)
        .at(-1)
        ?.replace(/^[A-E]\d\d /, '') ?? ''
    );
  }, [moves, ply, bookReady]);

  /** Drops comments on moves that are gone. */
  const cut = (length: number) =>
    setComments((c) => Object.fromEntries(Object.entries(c).filter(([p]) => Number(p) <= length)));

  const onMove = (uci: string) => {
    const m = playUci(fen, uci);
    if (!m) return;
    setError('');
    // The move that is already next just steps forward; another one replaces the rest.
    if (moves[ply]?.san !== m.san) {
      setMoves([...moves.slice(0, ply), m]);
      cut(ply);
    }
    setPly(ply + 1);
  };

  const removeLast = () => {
    const length = Math.max(0, ply - 1);
    setMoves(moves.slice(0, length));
    cut(length);
    setPly(length);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (moves.length < 2) return setError('Play at least two moves on the board first.');
    if (!opening.trim()) return setError('Give the opening a name.');
    const line: OwnLine = {
      id: initial.id ?? newId(),
      opening: opening.trim(),
      title: title.trim() || 'Main line',
      side,
      level,
      note: note.trim(),
      moves: moves.map((m) => m.san),
      comments: Object.fromEntries(Object.entries(comments).flatMap(([p, c]) => (c.trim() ? [[p, c.trim()]] : []))),
    };
    saveOwnLine(line);
    onSaved(line);
  };

  return (
    <div className="review study">
      <div className="board-col">
        <div className="board-row">
          <div className="board-wrap">
            <Board
              fen={fen}
              orientation={side === 'w' ? 'white' : 'black'}
              lastMove={last && [last.from, last.to]}
              shapes={NO_SHAPES}
              onMove={onMove}
            />
          </div>
        </div>
      </div>

      <aside className="panel">
        <div className="panel-head">
          <button className="icon-btn" onClick={onBack} title="Back without saving" aria-label="Back without saving">
            <Icon name="back" size={22} />
          </button>
          <div className="panel-title">
            <div>{initial.id ? 'Edit your line' : 'Add an opening'}</div>
            <div className="muted small">Play the moves for both sides on the board</div>
          </div>
        </div>

        <form className="panel-body editor" onSubmit={submit}>
          <div className="editor-moves" aria-label="Moves">
            {moves.length === 0 && <span className="muted">No moves yet. Start with White’s first move.</span>}
            {moves.map((m, i) => (
              <button
                type="button"
                key={i}
                className={`move ${i + 1 === ply ? 'active' : ''} ${i + 1 > ply ? 'ahead' : ''}`}
                onClick={() => setPly(i + 1)}
              >
                {i % 2 === 0 && <span className="movenum">{i / 2 + 1}.</span>}
                {m.san}
                {comments[i + 1] && <span className="has-note" title="Has a note" />}
              </button>
            ))}
          </div>
          <div className="editor-row">
            <button type="button" onClick={() => setPly(Math.max(0, ply - 1))} disabled={!ply} aria-label="Previous move">
              <Icon name="prev" />
            </button>
            <button type="button" onClick={() => setPly(ply + 1)} disabled={ply >= moves.length} aria-label="Next move">
              <Icon name="next" />
            </button>
            <button type="button" onClick={removeLast} disabled={!ply}>
              Remove {last ? last.san : 'move'}
            </button>
          </div>
          {known && (
            <p className="muted small known">
              The app knows this position: <b>{known}</b>.
            </p>
          )}

          {last && (
            <label className="field">
              <span>
                Why {last.san}? <small>optional</small>
              </span>
              <input
                value={comments[ply] ?? ''}
                maxLength={300}
                placeholder="Shown when this move is played"
                onChange={(e) => setComments({ ...comments, [ply]: e.target.value })}
              />
            </label>
          )}

          <label className="field">
            <span>Opening</span>
            <input
              value={opening}
              list="opening-names"
              maxLength={80}
              placeholder="Pick one, or type a new name"
              onChange={(e) => setOpening(e.target.value)}
            />
            <datalist id="opening-names">
              {names.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </label>
          <label className="field">
            <span>Variation</span>
            <input value={title} maxLength={120} placeholder="Main line" onChange={(e) => setTitle(e.target.value)} />
          </label>
          <div className="field">
            <span>You play</span>
            <div className="segmented" role="radiogroup" aria-label="You play">
              {(['w', 'b'] as const).map((s) => (
                <button type="button" key={s} role="radio" aria-checked={side === s} className={side === s ? 'on' : ''} onClick={() => setSide(s)}>
                  {s === 'w' ? 'White' : 'Black'}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span>Level</span>
            <div className="segmented" role="radiogroup" aria-label="Level">
              {([1, 2, 3] as const).map((l) => (
                <button type="button" key={l} role="radio" aria-checked={level === l} className={level === l ? 'on' : ''} onClick={() => setLevel(l)}>
                  {LEVELS[l].name}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            <span>
              Main idea <small>optional</small>
            </span>
            <textarea value={note} rows={3} maxLength={600} placeholder="What is this line trying to do?" onChange={(e) => setNote(e.target.value)} />
          </label>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <button className="primary">Save opening</button>
        </form>
      </aside>
    </div>
  );
}

const NO_SHAPES: never[] = [];
