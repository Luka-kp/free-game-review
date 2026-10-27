// Auto-update (Rust side: src-tauri/src/update.rs). The app checks a few
// seconds after starting and then every few hours. When a new version is out,
// the update notice offers a one-click update: on Windows it installs and
// restarts, on Android the system installer opens.
import { useSyncExternalStore } from 'react';
import { Channel, asError, invoke, isApp } from './native';
import { load, save } from './storage';

export interface UpdateInfo {
  version: string;
  notes?: string | null;
}

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'latest' }
  | { kind: 'available'; info: UpdateInfo; dismissed?: boolean }
  | { kind: 'downloading'; info: UpdateInfo; fraction: number | null }
  | { kind: 'installing'; info: UpdateInfo }
  | { kind: 'error'; message: string; info?: UpdateInfo }
  | { kind: 'updated'; version: string };

let state: UpdateState = { kind: 'idle' };
const listeners = new Set<() => void>();

function set(next: UpdateState) {
  state = next;
  listeners.forEach((l) => l());
}

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

export const appVersion = (): string => __APP_VERSION__;

let supported: Promise<boolean> | null = null;
/** Release builds made with the updates key can update; dev builds can't. */
export const updatesSupported = (): Promise<boolean> =>
  (supported ??= isApp ? invoke<boolean>('update_supported').catch(() => false) : Promise.resolve(false));

/** Look for a new version. `manual` checks report "up to date" and errors. */
export async function checkForUpdate(manual = false): Promise<void> {
  if (!(await updatesSupported())) return;
  if (state.kind === 'downloading' || state.kind === 'installing' || state.kind === 'checking') return;
  if (manual) set({ kind: 'checking' });
  try {
    const info = await invoke<UpdateInfo | null>('update_check');
    if (info) set({ kind: 'available', info });
    else if (manual) set({ kind: 'latest' });
  } catch (e) {
    if (manual) set({ kind: 'error', message: asError(e).message });
  }
}

export async function installUpdate(): Promise<void> {
  const retry = state.kind === 'error' || state.kind === 'installing';
  if (state.kind !== 'available' && !retry) return;
  let info = 'info' in state ? state.info : undefined;
  if (!info) return;
  set({ kind: 'downloading', info, fraction: null });
  if (retry) {
    // The Rust side hands each found update out once; look it up again.
    const again = await invoke<UpdateInfo | null>('update_check').catch(() => null);
    if (!again) return set({ kind: 'error', message: 'Couldn’t reach the update server. Try again later.', info });
    info = again;
  }
  const channel = new Channel<{ downloaded: number; total?: number | null }>();
  const current = info;
  channel.onmessage = (p) => {
    const fraction = p.total ? p.downloaded / p.total : null;
    if (state.kind === 'downloading') set({ kind: 'downloading', info: current, fraction });
  };
  try {
    await invoke('update_install', { onProgress: channel });
    // Windows restarts into the new version before we get here; on Android
    // the system installer is now open.
    set({ kind: 'installing', info });
  } catch (e) {
    set({ kind: 'error', message: asError(e).message, info });
  }
}

export function dismissUpdate() {
  if (state.kind === 'available') set({ ...state, dismissed: true });
  else if (state.kind === 'error' || state.kind === 'updated') set({ kind: 'idle' });
}

/** Start checking in the background (once, at app start). */
export function startUpdateChecks() {
  if (!isApp) return;
  const last = load('fgr:version', '');
  save('fgr:version', appVersion());
  if (last && last !== appVersion()) set({ kind: 'updated', version: appVersion() });
  setTimeout(() => void checkForUpdate(), 4000);
  setInterval(() => void checkForUpdate(), 6 * 60 * 60 * 1000);
}
