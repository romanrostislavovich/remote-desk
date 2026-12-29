import type { DisplayInfo } from '../shared/api';
import type { Rect } from './banner-position';

/** What is needed of `Electron.DesktopCapturerSource`. */
export interface CaptureSource {
  id: string;
  /** Empty when Windows falls back from DXGI to GDI capture. */
  display_id: string;
}

export interface Monitor {
  /** Of Electron's `Display`. */
  id: string;
  /** Physical pixels; null if the monitor is not connected. */
  rect: Rect | null;
  /** There is no other one. */
  single: boolean;
}

/** Converting between DIP and pixels may round. */
const TOLERANCE = 2;

/**
 * Finds the capture source of a monitor, or undefined: a picture of another monitor would show
 * what the student has not allowed, so there is no guessing.
 */
export function matchSource<T extends CaptureSource>(
  sources: T[],
  monitor: Monitor,
  /** From the native addon; asked only if Electron does not know the monitors. */
  nativeDisplays: () => DisplayInfo[],
): T | undefined {
  const { id, rect, single } = monitor;
  const source = sources.find((s) => s.display_id === id);
  if (source) return source;
  if (!rect) return undefined;
  if (single && sources.length === 1) return sources[0];
  if (sources.some((s) => s.display_id)) return undefined;

  // GDI: the source is `screen:<index in EnumDisplayDevices>:0`.
  const same = nativeDisplays().filter((d) =>
    (['x', 'y', 'width', 'height'] as const).every((k) => Math.abs(d[k] - rect[k]) <= TOLERANCE),
  );
  const index = same.length === 1 ? same[0]?.captureIndex : undefined;
  return index === undefined ? undefined : sources.find((s) => s.id === `screen:${index}:0`);
}
