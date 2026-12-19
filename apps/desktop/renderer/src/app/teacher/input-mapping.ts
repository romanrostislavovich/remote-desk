import type { Os } from '@remote-desk/protocol';
import type { ModifierMapping } from '../../../../shared/settings';

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Converts a mouse position to 0..1 on the student's screen. The picture is centered in the
 * element with `object-fit: contain`, so there may be black bars around it: there the result is
 * null, or the nearest edge with `clamp` (for a drag that has left the picture).
 */
export function toScreenPosition(
  client: { x: number; y: number },
  element: Box,
  video: { width: number; height: number },
  clamp: boolean,
): { x: number; y: number } | null {
  if (!video.width || !video.height || !element.width || !element.height) return null;
  const scale = Math.min(element.width / video.width, element.height / video.height);
  const width = video.width * scale;
  const height = video.height * scale;
  const x = (client.x - element.left - (element.width - width) / 2) / width;
  const y = (client.y - element.top - (element.height - height) / 2) / height;
  if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
  return { x: Math.min(Math.max(x, 0), 1), y: Math.min(Math.max(y, 0), 1) };
}

/** Ctrl+C on a PC is Cmd+C on a Mac, so between the two the keys change places. */
export function shouldSwapModifiers(setting: ModifierMapping, teacher: Os, student: Os): boolean {
  if (setting !== 'auto') return setting === 'on';
  return (teacher === 'macos') !== (student === 'macos');
}

const SWAPPED: Record<string, string> = {
  ControlLeft: 'MetaLeft',
  ControlRight: 'MetaRight',
  MetaLeft: 'ControlLeft',
  MetaRight: 'ControlRight',
};

export function mapCode(code: string, swapModifiers: boolean): string {
  return swapModifiers ? (SWAPPED[code] ?? code) : code;
}

/** Collects fractions of wheel movement: touchpads send many tiny steps. */
export class WheelAccumulator {
  private x = 0;
  private y = 0;

  /** Returns whole units (120 per notch), or null if there is not enough movement yet. */
  add(event: {
    deltaX: number;
    deltaY: number;
    deltaMode: number;
  }): { dx: number; dy: number } | null {
    // Chromium reports 100 pixels per notch; in line mode a notch is 3 lines.
    const unit = event.deltaMode === 0 ? 1.2 : 40;
    this.x += event.deltaX * unit;
    this.y += event.deltaY * unit;
    const dx = Math.trunc(this.x);
    const dy = Math.trunc(this.y);
    if (!dx && !dy) return null;
    this.x -= dx;
    this.y -= dy;
    const limit = (value: number): number => Math.max(-12_000, Math.min(12_000, value));
    return { dx: limit(dx), dy: limit(dy) };
  }
}
