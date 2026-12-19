import type { DisplayInfo, DisplaysResult } from '../shared/api';

interface NativeModule {
  nativeVersion(): string;
  getDisplays(): DisplayInfo[];
}

let cached: NativeModule | Error | undefined;

function load(): NativeModule | Error {
  if (cached === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cached = require('@remote-desk/native') as NativeModule;
    } catch (err) {
      cached = err instanceof Error ? err : new Error(String(err));
    }
  }
  return cached;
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
