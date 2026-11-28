import { useEffect, useRef, useState } from 'react';
import { analysisPool, engineKind, engineName, enginesReady } from '../lib/engine';
import { play, setSoundEnabled, setSoundVolume, soundEnabled, soundVolume } from '../lib/sounds';
import { BOARDS, PIECE_SETS, boardTheme, pieceSet, pieceUrl, setBoardTheme, setPieceSet } from '../lib/themes';
import { appVersion, checkForUpdate, installUpdate, updatesSupported, useUpdateState } from '../lib/updates';
import { Icon } from './Icon';

export const DEPTHS = [
  { depth: 12, label: 'Fast', note: 'depth 12' },
  { depth: 14, label: 'Balanced', note: 'depth 14' },
  { depth: 16, label: 'Standard', note: 'depth 16' },
  { depth: 20, label: 'Deep', note: 'depth 20' },
];

interface Props {
  depth: number;
  setDepth: (d: number) => void;
  onClose: () => void;
}

export function Settings({ depth, setDepth, onClose }: Props) {
  const [volume, setVolume] = useState(() => (soundEnabled() ? soundVolume() : 0));
  const [board, setBoard] = useState(boardTheme);
  const [pieces, setPieces] = useState(pieceSet);
  const [engine, setEngine] = useState('');
  const [canUpdate, setCanUpdate] = useState(false);
  const update = useUpdateState();
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    sheet.current?.focus();
    void enginesReady.then(() => {
      const cores = analysisPool().size;
      setEngine(
        engineKind() === 'native'
          ? `${engineName()}, ${cores} ${cores === 1 ? 'core' : 'cores'}`
          : `${engineName()} (web version)`,
      );
    });
    void updatesSupported().then(setCanUpdate);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const changeVolume = (v: number) => {
    setVolume(v);
    setSoundVolume(v || soundVolume());
    setSoundEnabled(v > 0);
  };

  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="settings-title" tabIndex={-1} ref={sheet}>
        <div className="sheet-head">
          <h2 id="settings-title">Settings</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close settings">
            <Icon name="close" />
          </button>
        </div>

        <section className="setting">
          <h3>Analysis strength</h3>
          <p>Deeper finds more, but takes longer. Games you already reviewed open instantly at the strength used then.</p>
          <div className="segmented" role="radiogroup" aria-label="Analysis strength">
            {DEPTHS.map((d) => (
              <button
                key={d.depth}
                className={depth === d.depth ? 'on' : ''}
                role="radio"
                aria-checked={depth === d.depth}
                onClick={() => setDepth(d.depth)}
              >
                {d.label}
                <small>{d.note}</small>
              </button>
            ))}
          </div>
        </section>

        <section className="setting">
          <h3>Board</h3>
          <div className="swatches" role="radiogroup" aria-label="Board colours">
            {BOARDS.map((b) => (
              <button
                key={b.id}
                className={`swatch ${board === b.id ? 'on' : ''}`}
                role="radio"
                aria-checked={board === b.id}
                title={b.name}
                onClick={() => {
                  setBoard(b.id);
                  setBoardTheme(b.id);
                }}
              >
                <span
                  className="swatch-board"
                  style={{ background: `repeating-conic-gradient(${b.dark} 0% 25%, ${b.light} 0% 50%) 0 0 / 50% 50%` }}
                />
                <small>{b.name}</small>
              </button>
            ))}
          </div>
        </section>

        <section className="setting">
          <h3>Pieces</h3>
          <div className="swatches" role="radiogroup" aria-label="Piece set">
            {PIECE_SETS.map((p) => (
              <button
                key={p.id}
                className={`swatch ${pieces === p.id ? 'on' : ''}`}
                role="radio"
                aria-checked={pieces === p.id}
                title={p.name}
                onClick={() => {
                  setPieces(p.id);
                  setPieceSet(p.id);
                }}
              >
                <span className="swatch-pieces" style={{ background: 'var(--light-sq)' }}>
                  <img src={pieceUrl(p.id, 'wN')} alt="" />
                  <img src={pieceUrl(p.id, 'bQ')} alt="" />
                </span>
                <small>{p.name}</small>
              </button>
            ))}
          </div>
        </section>

        <section className="setting">
          <h3>Move sounds</h3>
          <div className="setting-row">
            <button
              className="icon-btn"
              onClick={() => changeVolume(volume > 0 ? 0 : soundVolume() || 0.8)}
              aria-label={volume > 0 ? 'Mute move sounds' : 'Turn move sounds on'}
            >
              <Icon name={volume === 0 ? 'volumeOff' : 'volumeHigh'} />
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              aria-label="Move sound volume"
              onChange={(e) => changeVolume(Number(e.target.value))}
              onPointerUp={() => play('move')}
              onKeyUp={() => play('move')}
            />
          </div>
        </section>

        <section className="setting">
          <h3>About</h3>
          <dl className="about">
            <dt>Version</dt>
            <dd>{appVersion()}</dd>
            <dt>Engine</dt>
            <dd>{engine || '…'}</dd>
          </dl>
          {canUpdate ? (
            <div className="setting-row">
              {update.kind === 'available' ? (
                <button className="primary" onClick={() => void installUpdate()}>
                  Update to {update.info.version}
                </button>
              ) : (
                <button
                  onClick={() => void checkForUpdate(true)}
                  disabled={update.kind === 'checking' || update.kind === 'downloading'}
                >
                  Check for updates
                </button>
              )}
              <span className="muted small">
                {update.kind === 'checking' && 'Checking…'}
                {update.kind === 'latest' && 'You have the latest version.'}
                {update.kind === 'downloading' && 'Downloading…'}
                {update.kind === 'error' && update.message}
              </span>
            </div>
          ) : (
            <p>This build doesn’t update itself.</p>
          )}
          <p className="credit">
            Stockfish is free software (GPLv3) by the Stockfish developers: github.com/official-stockfish/Stockfish
          </p>
          <p className="credit">
            Piece sets from Lichess (github.com/lichess-org/lila), each under its own free license (GPL, MIT, Apache,
            CC BY, CC BY-SA or CC BY-NC-SA) by their authors: Colin M.L. Burnett, Armando Hernandez Marroquin,
            sadsnake1, Jerry S., fejfar, Alexis Luengas, Maxime Chupin, Maurizio Monge, Nikolay Anzarov, Kosal Sen,
            RhosGFX, caderek, cham and michael1241, flugsio. Full list in pieces/CREDITS.md.
          </p>
        </section>
      </div>
    </div>
  );
}
