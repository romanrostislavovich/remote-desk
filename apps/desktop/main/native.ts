import { app } from 'electron';
import { join } from 'node:path';
import type { Elevation, Obstacle } from '@remote-desk/protocol';
import type { DisplayInfo, DisplaysResult } from '../shared/api';

/** Input functions of the Rust addon (see packages/native/src/input.rs). */
export interface NativeInput {
  pointerMove(x: number, y: number): void;
  pointerButton(button: number, down: boolean, x: number, y: number): void;
  wheel(dx: number, dy: number): void;
  key(code: string, down: boolean): boolean;
}

/** Administrator rights on Windows (see packages/native/src/system.rs). */
export interface NativeSystem {
  elevation(): Elevation;
  inputObstacle(): Obstacle | null;
  /** False if the user has refused the UAC prompt. */
  runElevated(file: string, parameters: string): Promise<boolean>;
  /** Without a window; the exit code, or null if the user has refused the UAC prompt. */
  runElevatedAndWait(file: string, parameters: string): Promise<number | null>;
  serviceState(name: string): 'running' | 'stopped' | 'not-installed';
}

interface NativeModule extends NativeInput, NativeSystem {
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
 * the consent is needed as usual. With `--fake-elevated` it looks like an administrator's app; a
 * restart as administrator only quits. Never in a packaged app.
 */
const fake: (NativeInput & NativeSystem) | null =
  !app.isPackaged && process.argv.includes('--fake-input')
    ? {
        pointerMove: () => undefined,
        pointerButton: () => undefined,
        wheel: () => undefined,
        key: () => true,
        elevation: () => (process.argv.includes('--fake-elevated') ? 'elevated' : 'available'),
        inputObstacle: () => null,
        runElevated: async () => true,
        runElevatedAndWait: async () => 0,
        serviceState: () => 'not-installed',
      }
    : null;

/** Null when the addon is missing or blocked: the app then offers viewing only. */
export function getNativeInput(): NativeInput | null {
  const native = load();
  return native instanceof Error ? fake : native;
}

export function getNativeSystem(): NativeSystem | null {
  const native = load();
  return native instanceof Error ? fake : native;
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
