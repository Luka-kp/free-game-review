// Bridge to the app's Rust side. The same UI still runs in a plain browser
// (`npm run dev`), where these features fall back to web equivalents.
import { invoke as tauriInvoke } from '@tauri-apps/api/core';

export { Channel } from '@tauri-apps/api/core';

export const isApp = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export const isAndroid = /Android/i.test(navigator.userAgent);

export function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return tauriInvoke<T>(cmd, args);
}

/** Tauri rejects with the command's error string; turn it into an Error. */
export function asError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}
