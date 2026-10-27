import { useEffect } from 'react';
import { dismissUpdate, installUpdate, startUpdateChecks, useUpdateState } from '../lib/updates';
import { isAndroid } from '../lib/native';
import { Icon } from './Icon';

/** The corner notice that offers a new version and shows its progress. */
export function UpdateNotice() {
  const state = useUpdateState();
  useEffect(startUpdateChecks, []);

  if (state.kind === 'updated') {
    return (
      <div className="toast" role="status">
        <div className="toast-title">
          <Icon name="download" />
          Updated to version {state.version}
        </div>
        <div className="toast-actions">
          <button onClick={dismissUpdate}>OK</button>
        </div>
      </div>
    );
  }
  if (state.kind === 'available' && !state.dismissed) {
    return (
      <div className="toast" role="status">
        <div className="toast-title">
          <Icon name="download" />
          Version {state.info.version} is available
        </div>
        {state.info.notes && <div className="toast-notes">{state.info.notes}</div>}
        <div className="toast-actions">
          <button className="ghost" onClick={dismissUpdate}>
            Later
          </button>
          <button className="primary" onClick={() => void installUpdate()}>
            Update now
          </button>
        </div>
      </div>
    );
  }
  if (state.kind === 'downloading') {
    const pct = state.fraction === null ? null : Math.round(state.fraction * 100);
    return (
      <div className="toast" role="status">
        <div className="toast-title">Downloading version {state.info.version}…</div>
        <div className="progress">
          <div className="progress-fill" style={{ width: `${pct ?? 100}%` }} />
        </div>
        <div className="muted small">
          {pct !== null ? `${pct}%. ` : ''}
          {isAndroid ? 'Android will ask you to install it.' : 'The app restarts when it’s done.'}
        </div>
      </div>
    );
  }
  if (state.kind === 'installing' && isAndroid) {
    return (
      <div className="toast" role="status">
        <div className="toast-title">Tap Install to finish updating</div>
        <div className="toast-actions">
          <button onClick={() => void installUpdate()}>Open installer again</button>
        </div>
      </div>
    );
  }
  if (state.kind === 'error' && state.info) {
    return (
      <div className="toast" role="alert">
        <div className="toast-title">The update didn’t finish</div>
        <div className="toast-notes">{state.message}</div>
        <div className="toast-actions">
          <button className="ghost" onClick={dismissUpdate}>
            Close
          </button>
          <button className="primary" onClick={() => void installUpdate()}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  return null;
}
