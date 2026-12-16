import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './Icon';
import { MiniBoard } from './MiniBoard';
import { OpeningEditor } from './OpeningEditor';
import { Trainer } from './Trainer';
import { useBack } from '../lib/back';
import {
  LEVELS,
  deleteOwnLine,
  exportLines,
  findByName,
  loadLibrary,
  normalize,
  numbered,
  openings,
  ownLines,
  progress,
  readShared,
  saveOwnLine,
  search,
  type GameOpening,
  type Level,
  type Opening,
  type OwnLine,
  type Side,
  type Variation,
} from '../lib/library';

type Screen =
  | { kind: 'list' }
  | { kind: 'opening'; id: string }
  | { kind: 'train'; id: string; variation: string; side: Side }
  | { kind: 'edit'; initial: Partial<OwnLine>; back: Screen };

type Filter = 'all' | 'w' | 'b' | 'gambit' | 'own';
const FILTERS: [Filter, string][] = [
  ['all', 'All'],
  ['w', 'As White'],
  ['b', 'As Black'],
  ['gambit', 'Gambits'],
  ['own', 'Yours'],
];
/** Openings below this popularity only show when asked for or searched. */
const COMMON = 35;

const variationsOf = (o: Opening) => [...o.key, ...o.own, ...o.lines];

export function Openings({ onFullScreen, reset }: { onFullScreen: (on: boolean) => void; reset: number }) {
  const [screen, setScreen] = useState<Screen>({ kind: 'list' });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [, redraw] = useState(0); // own lines and progress live in storage
  // Kept here so they survive a visit to an opening.
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [level, setLevel] = useState<Level | 0>(0);
  const [all, setAll] = useState(false);
  const listAt = useRef(0); // how far down the list was scrolled

  useEffect(() => {
    loadLibrary().then(
      () => setReady(true),
      (e: Error) => setError(e.message),
    );
  }, []);
  // Pressing the Openings tab again goes back to the list.
  useEffect(() => {
    listAt.current = 0;
    setScreen({ kind: 'list' });
  }, [reset]);

  const full = screen.kind === 'train' || screen.kind === 'edit';
  useLayoutEffect(() => {
    onFullScreen(full);
    return () => onFullScreen(false);
  }, [full, onFullScreen]);
  // Every screen opens at its top, and the list where it was left.
  useLayoutEffect(() => {
    window.scrollTo(0, screen.kind === 'list' ? listAt.current : 0);
    if (screen.kind !== 'list') return;
    const note = () => {
      listAt.current = window.scrollY;
    };
    window.addEventListener('scroll', note);
    return () => window.removeEventListener('scroll', note);
  }, [screen]);

  if (error) return <main className="home"><div className="error">{error}</div></main>;
  if (!ready) return <main className="home"><p className="empty">Loading openings…</p></main>;

  const opening = 'id' in screen ? openings().find((o) => o.id === screen.id) : undefined;

  if (screen.kind === 'edit') {
    return (
      <OpeningEditor
        initial={screen.initial}
        onBack={() => setScreen(screen.back)}
        onSaved={(line) => {
          const o = findByName(openings(), line.opening);
          setScreen(o ? { kind: 'opening', id: o.id } : { kind: 'list' });
        }}
      />
    );
  }

  if (screen.kind === 'train' && opening) {
    const all = variationsOf(opening);
    const variation = all.find((v) => v.id === screen.variation) ?? all[0];
    const next = nextVariation(opening, variation);
    return (
      <Trainer
        opening={opening}
        variation={variation}
        side={screen.side}
        backLabel="Back to the opening"
        onBack={() => setScreen({ kind: 'opening', id: opening.id })}
        onSide={(side) => setScreen({ ...screen, side })}
        next={next}
        onNext={() => next && setScreen({ ...screen, variation: next.id, side: next.side ?? opening.side })}
      />
    );
  }

  if (screen.kind === 'opening' && opening) {
    return (
      <OpeningPage
        key={opening.id}
        opening={opening}
        onBack={() => setScreen({ kind: 'list' })}
        onTrain={(v) => setScreen({ kind: 'train', id: opening.id, variation: v.id, side: v.side ?? opening.side })}
        onAdd={() => setScreen({ kind: 'edit', initial: { opening: opening.name, side: opening.side, level: opening.level }, back: screen })}
        onEdit={(v) => setScreen({ kind: 'edit', initial: ownLines().find((l) => l.id === v.id) ?? {}, back: screen })}
        onDelete={(v) => {
          deleteOwnLine(v.id);
          if (opening.custom && opening.own.length === 1) setScreen({ kind: 'list' });
          else redraw((n) => n + 1);
        }}
      />
    );
  }

  return (
    <OpeningList
      {...{ query, setQuery, filter, setFilter, level, setLevel, all, setAll }}
      onOpen={(o) => setScreen({ kind: 'opening', id: o.id })}
      onTrain={(o, v) => setScreen({ kind: 'train', id: o.id, variation: v.id, side: v.side ?? o.side })}
      onAdd={() => setScreen({ kind: 'edit', initial: {}, back: { kind: 'list' } })}
      onImported={(line) => {
        const o = findByName(openings(), line.opening);
        if (o) setScreen({ kind: 'opening', id: o.id });
      }}
    />
  );
}

/** What to learn after `v`: the next written-up or own line not yet played from memory. */
function nextVariation(o: Opening, v: Variation): Variation | undefined {
  const main = [...o.key, ...o.own];
  const list = main.some((x) => x.id === v.id) ? main : variationsOf(o);
  const done = progress();
  const at = list.findIndex((x) => x.id === v.id);
  const after = [...list.slice(at + 1), ...list.slice(0, at)];
  return after.find((x) => !done[x.id]) ?? after[0];
}

// --- The list ------------------------------------------------------------------------------

function OpeningList(p: {
  query: string;
  setQuery: (q: string) => void;
  filter: Filter;
  setFilter: (f: Filter) => void;
  level: Level | 0;
  setLevel: (l: Level | 0) => void;
  all: boolean;
  setAll: (all: boolean) => void;
  onOpen: (o: Opening) => void;
  onTrain: (o: Opening, v: Variation) => void;
  onAdd: () => void;
  onImported: (line: OwnLine) => void;
}) {
  const { all, setAll } = p;
  const [importing, setImporting] = useState(false);
  const list = openings();
  const found = useMemo(() => search(list, p.query), [list, p.query]);
  const searching = !!p.query.trim();
  const fits = (o: Opening) =>
    (!p.level || o.level === p.level) &&
    (p.filter === 'all' || (p.filter === 'gambit' ? o.gambit : p.filter === 'own' ? o.own.length > 0 : o.side === p.filter));
  const matching = found.openings.filter(fits);
  const shown = searching || all || p.filter === 'own' ? matching : matching.filter((o) => o.popular >= COMMON);
  const variations = searching ? found.variations.filter((v) => fits(v.opening)) : [];
  const done = progress();

  return (
    <main className="home openings">
      <div className="page-head">
        <h1>Openings</h1>
        <div className="page-actions">
          <button onClick={() => setImporting(true)}>Import</button>
          <button className="primary" onClick={p.onAdd}>
            Add your own
          </button>
        </div>
      </div>

      <div className="search">
        <input
          type="search"
          value={p.query}
          onChange={(e) => p.setQuery(e.target.value)}
          placeholder="Name or moves: Alien Gambit, e4 c6…"
          aria-label="Search openings"
          spellCheck={false}
          autoCorrect="off"
        />
      </div>
      <div className="filter-row">
        <div className="filters" role="group" aria-label="Show">
          {FILTERS.map(([id, name]) => (
            <button key={id} className={p.filter === id ? 'on' : ''} aria-pressed={p.filter === id} onClick={() => p.setFilter(id)}>
              {name}
            </button>
          ))}
        </div>
        <label className="level-pick">
          Level
          <select value={p.level} onChange={(e) => p.setLevel(Number(e.target.value) as Level | 0)}>
            <option value={0}>Any</option>
            {([1, 2, 3] as const).map((l) => (
              <option key={l} value={l}>
                {LEVELS[l].name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {shown.length > 0 && (
        <div className="opening-grid">
          {shown.map((o) => {
            const total = o.key.length + o.own.length + o.lines.length;
            const learnt = variationsOf(o).filter((v) => done[v.id]).length;
            return (
              <button key={o.id} className="opening-card" onClick={() => p.onOpen(o)}>
                <MiniBoard board={o.board} flipped={o.side === 'b'} />
                <span className="opening-info">
                  <span className="opening-name">{o.name}</span>
                  <Tags o={o} />
                  <span className="opening-idea">{o.idea}</span>
                  <span className="opening-count">
                    {total} {total === 1 ? 'variation' : 'variations'}
                    {learnt > 0 && <b> · {learnt} learnt</b>}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {variations.length > 0 && (
        <>
          <div className="games-head">
            <h2>Variations</h2>
          </div>
          <div className="games">
            {variations.map(({ opening, variation }) => (
              <VariationRow
                key={variation.id}
                v={variation}
                name={`${opening.name}: ${variation.title}`}
                done={!!done[variation.id]}
                onClick={() => p.onTrain(opening, variation)}
              />
            ))}
          </div>
        </>
      )}

      {shown.length === 0 && variations.length === 0 && (
        <div className="empty">
          <p>
            {p.filter === 'own' && !searching
              ? 'You haven’t added an opening yet. Play the moves once and the app remembers them.'
              : 'No opening matches that. You can add it yourself.'}
          </p>
          <button className="primary" onClick={p.onAdd}>
            Add your own
          </button>
        </div>
      )}
      {!searching && !all && p.filter !== 'own' && matching.length > shown.length && (
        <button className="more wide" onClick={() => setAll(true)}>
          Show {matching.length - shown.length} rare openings
        </button>
      )}

      {importing && <ImportSheet onClose={() => setImporting(false)} onImported={p.onImported} />}
    </main>
  );
}

function Tags({ o }: { o: Opening }) {
  return (
    <span className="tags">
      <span className="tag">
        <span className={`player-color ${o.side}`} />
        {o.side === 'w' ? 'White' : 'Black'}
      </span>
      <LevelTag level={o.level} />
      {o.gambit && <span className="tag">Gambit</span>}
      {o.custom && <span className="tag">Yours</span>}
    </span>
  );
}

function LevelTag({ level }: { level: Level }) {
  return (
    <span className="tag" title={`Rating ${LEVELS[level].note}`}>
      <span className="level-dots" aria-hidden>
        {[1, 2, 3].map((i) => (
          <i key={i} className={i <= level ? 'on' : ''} />
        ))}
      </span>
      {LEVELS[level].name}
    </span>
  );
}

function VariationRow({
  v,
  name = v.title,
  done,
  onClick,
  children,
}: {
  v: Variation;
  name?: string;
  done: boolean;
  onClick: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="variation">
      <button className="variation-main" onClick={onClick}>
        <span className="variation-name">
          {name}
          {done && (
            <span className="learnt" title="Played from memory">
              <Icon name="check" size={16} title="Learnt" />
            </span>
          )}
        </span>
        {v.note && <span className="variation-note">{v.note}</span>}
        <span className="variation-moves">{numbered(v.moves)}</span>
        <span className="tags">
          <LevelTag level={v.level} />
          {v.by && <span className="tag">By {v.by}</span>}
        </span>
      </button>
      {children}
    </div>
  );
}

// --- One opening ------------------------------------------------------------------------------

function OpeningPage(p: {
  opening: Opening;
  onBack: () => void;
  onTrain: (v: Variation) => void;
  onAdd: () => void;
  onEdit: (v: Variation) => void;
  onDelete: (v: Variation) => void;
}) {
  const { opening: o } = p;
  useBack(p.onBack);
  const [query, setQuery] = useState('');
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const done = progress();
  const main = [...o.key, ...o.own];
  const first = main.find((v) => !done[v.id]) ?? main[0] ?? o.lines[0];

  const groups = useMemo(() => {
    const words = normalize(query).split(' ').filter(Boolean);
    const map = new Map<string, Variation[]>();
    for (const v of o.lines) {
      if (words.length && !words.every((w) => normalize(v.title).includes(w))) continue;
      map.set(v.group, [...(map.get(v.group) ?? []), v]);
    }
    return [...map].sort((a, b) => b[1].length - a[1].length);
  }, [o, query]);
  // A handful of variations is easier to read without folding.
  const flat = o.lines.length <= 12 || !!query.trim();

  return (
    <main className="home opening-page">
      <button className="link-btn back-link" onClick={p.onBack}>
        <Icon name="back" size={18} /> All openings
      </button>
      <header className="opening-head">
        <MiniBoard board={o.board} flipped={o.side === 'b'} />
        <div>
          <h1>{o.name}</h1>
          <Tags o={o} />
          {o.idea && <p className="idea">{o.idea}</p>}
          {first && (
            <button className="primary" onClick={() => p.onTrain(first)}>
              {main.length && main.every((v) => done[v.id]) ? 'Practice again' : Object.keys(done).length && main.some((v) => done[v.id]) ? 'Learn the next line' : 'Start learning'}
            </button>
          )}
        </div>
      </header>

      {(o.plans.length > 0 || o.watch) && (
        <div className="plan-grid">
          {o.plans.length > 0 && (
            <section>
              <h2>Your plans</h2>
              <ul>
                {o.plans.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </section>
          )}
          {o.watch && (
            <section>
              <h2>Watch out</h2>
              <p>{o.watch}</p>
            </section>
          )}
        </div>
      )}

      {o.key.length > 0 && (
        <>
          <div className="games-head">
            <h2>Learn these first</h2>
          </div>
          <div className="games">
            {o.key.map((v) => (
              <VariationRow key={v.id} v={v} done={!!done[v.id]} onClick={() => p.onTrain(v)} />
            ))}
          </div>
        </>
      )}

      <div className="games-head">
        <h2>Your lines</h2>
        {o.own.length > 0 && (
          <button className="link-btn" onClick={() => setSharing(true)}>
            Share
          </button>
        )}
      </div>
      <div className="games">
        {o.own.map((v) => (
          <VariationRow key={v.id} v={v} done={!!done[v.id]} onClick={() => p.onTrain(v)}>
            <span className="variation-actions">
              <button className="ghost" onClick={() => p.onEdit(v)}>
                Edit
              </button>
              {deleting === v.id ? (
                <button className="danger" onClick={() => p.onDelete(v)}>
                  Delete for good
                </button>
              ) : (
                <button className="ghost" onClick={() => setDeleting(v.id)}>
                  Delete
                </button>
              )}
            </span>
          </VariationRow>
        ))}
        <button className="variation-add" onClick={p.onAdd}>
          <Icon name="plus" /> Add a variation
        </button>
      </div>

      {o.lines.length > 0 && (
        <>
          <div className="games-head">
            <h2>All variations</h2>
            <span className="muted">{o.lines.length}</span>
          </div>
          {o.lines.length > 12 && (
            <div className="search">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search in ${o.name}`}
                aria-label={`Search variations of ${o.name}`}
                spellCheck={false}
              />
            </div>
          )}
          <div className="games variations">
            {groups.length === 0 && <div className="empty">No variation has that name.</div>}
            {groups.map(([name, list]) =>
              flat || list.length === 1 ? (
                list.map((v) => <VariationRow key={v.id} v={v} done={!!done[v.id]} onClick={() => p.onTrain(v)} />)
              ) : (
                <details key={name} className="variation-group">
                  <summary>
                    <Icon name="next" />
                    <span>{name}</span>
                    <span className="muted">{list.length}</span>
                  </summary>
                  {list.map((v) => (
                    <VariationRow key={v.id} v={v} done={!!done[v.id]} onClick={() => p.onTrain(v)} />
                  ))}
                </details>
              ),
            )}
          </div>
        </>
      )}
      {sharing && <ShareSheet opening={o} onClose={() => setSharing(false)} />}
    </main>
  );
}

// --- Sharing ------------------------------------------------------------------------------------

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useBack(onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ShareSheet({ opening, onClose }: { opening: Opening; onClose: () => void }) {
  const text = useMemo(() => exportLines(ownLines().filter((l) => opening.own.some((v) => v.id === l.id))), [opening]);
  const [copied, setCopied] = useState<'' | 'yes' | 'no'>('');
  return (
    <Sheet title="Share your lines" onClose={onClose}>
      <p className="muted">Send this text to a friend. They press Import on the Openings page and paste it.</p>
      <textarea className="share-text" readOnly rows={9} value={text} onFocus={(e) => e.currentTarget.select()} />
      <div className="sheet-actions">
        <button
          className="primary"
          onClick={() =>
            void navigator.clipboard.writeText(text).then(
              () => setCopied('yes'),
              () => setCopied('no'),
            )
          }
        >
          {copied === 'yes' ? 'Copied' : 'Copy text'}
        </button>
        {copied === 'no' && <span className="muted small">Copying didn’t work. Select the text and copy it yourself.</span>}
      </div>
    </Sheet>
  );
}

function ImportSheet({ onClose, onImported }: { onClose: () => void; onImported: (line: OwnLine) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const run = () => {
    try {
      const lines = readShared(text);
      lines.forEach(saveOwnLine);
      onClose();
      onImported(lines[0]);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Sheet title="Import openings" onClose={onClose}>
      <p className="muted">Paste lines someone shared from this app, or any PGN.</p>
      <textarea
        className="share-text"
        rows={9}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'[Opening "My Gambit"]\n[Variation "Main line"]\n[Side "White"]\n\n1. e4 e5 2. f4 {Attack!} *'}
        spellCheck={false}
        autoFocus
      />
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <div className="sheet-actions">
        <button className="primary" disabled={!text.trim()} onClick={run}>
          Import
        </button>
      </div>
    </Sheet>
  );
}

// --- From a game review ---------------------------------------------------------------------------

/** The trainer on its own, opened from a reviewed game. */
export function GameTrainer({ found, side, onBack }: { found: GameOpening; side: Side; onBack: () => void }) {
  const [variation, setVariation] = useState(found.variation);
  const [as, setAs] = useState(side);
  const next = nextVariation(found.opening, variation);
  return (
    <Trainer
      opening={found.opening}
      variation={variation}
      side={as}
      fromGame={variation.id === found.variation.id ? found : undefined}
      backLabel="Back to the review"
      onBack={onBack}
      onSide={setAs}
      next={next}
      onNext={() => next && setVariation(next)}
    />
  );
}
