import { app } from 'electron';
import { join } from 'node:path';
import type { DisplayInfo, DisplaysResult } from '../shared/api';

/** Input functions of the Rust addon (see packages/native/src/input.rs). */
export interface NativeInput {
  pointerMove(x: number, y: number): void;
  pointerButton(button: number, down: boolean, x: number, y: number): void;
  wheel(dx: number, dy: number): void;
  key(code: string, down: boolean): boolean;
}

interface NativeModule extends NativeInput {
  nativeVersion(): string;
  getDisplays(): DisplayInfo[];
}

let cached: NativeModule | Error | undefined;

function load(): NativeModule | Error {
  if (cached === undefined) {
    try {
      // Copied here by scripts/build-electron.mjs when the addon has been built.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cached = require(join(__dirname, '..', 'native', 'remote-desk-native.node')) as NativeModule;
    } catch (err) {
      cached = err instanceof Error ? err : new Error(String(err));
    }
  }
  return cached;
}

/**
 * `--fake-input`: develop and test control without the addon. Nothing is applied to the computer,
 * the consent is needed as usual. Never in a packaged app.
 */
const fakeInput: NativeInput | null =
  !app.isPackaged && process.argv.includes('--fake-input')
    ? {
        pointerMove: () => undefined,
        pointerButton: () => undefined,
        wheel: () => undefined,
        key: () => true,
      }
    : null;

/** Null when the addon is missing or blocked: the app then offers viewing only. */
export function getNativeInput(): NativeInput | null {
  const native = load();
  return native instanceof Error ? fakeInput : native;
}

/** The native addon is optional in development: the app must work without it. */
export function getDisplays(): DisplaysResult {
  const native = load();
  if (native instanceof Error) {
    return { available: false, reason: native.message.split('\n')[0] ?? 'unknown error' };
  }
  try {
    return {
      available: true,
      nativeVersion: native.nativeVersion(),
      displays: native.getDisplays(),
    };
  } catch (err) {
    return { available: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
