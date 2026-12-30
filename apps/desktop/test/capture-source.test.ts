import { describe, expect, it } from 'vitest';
import { matchSource, type Monitor } from '../main/capture-source';
import type { DisplayInfo } from '../shared/api';

const display = (captureIndex: number | undefined, x: number, width: number): DisplayInfo => ({
  id: `\\\\.\\DISPLAY${(captureIndex ?? 0) + 1}`,
  x,
  y: 0,
  width,
  height: 1080,
  scaleFactor: 1,
  primary: x === 0,
  captureIndex,
});
const monitor = (id: string, x: number, width: number): Monitor => ({
  id,
  rect: { x, y: 0, width, height: 1080 },
  single: false,
});
const LEFT = monitor('10', -1920, 1920);
const MAIN = monitor('20', 0, 1920);
// The order of the devices is not the order on the desk.
const DISPLAYS = [display(2, 0, 1920), display(0, -1920, 1920), display(1, 1920, 2560)];
const GDI = [0, 1, 2].map((i) => ({ id: `screen:${i}:0`, display_id: '' }));
const never = (): DisplayInfo[] => {
  throw new Error('not needed');
};

describe('matchSource', () => {
  it('uses the monitor id of Electron', () => {
    const sources = [
      { id: 'screen:0:0', display_id: '20' },
      { id: 'screen:1:0', display_id: '10' },
    ];
    expect(matchSource(sources, LEFT, never)).toBe(sources[1]);
  });

  it('finds the monitor by its place when Windows does not name the sources', () => {
    expect(matchSource(GDI, LEFT, () => DISPLAYS)?.id).toBe('screen:0:0');
    expect(matchSource(GDI, MAIN, () => DISPLAYS)?.id).toBe('screen:2:0');
    const rounded = monitor('30', 1921, 2559);
    expect(matchSource(GDI, rounded, () => DISPLAYS)?.id).toBe('screen:1:0');
  });

  it('takes the only source of the only monitor', () => {
    const [only] = GDI;
    expect(matchSource(only ? [only] : [], { ...MAIN, single: true }, never)).toBe(only);
  });

  it('never guesses', () => {
    expect(matchSource(GDI, MAIN, () => [])).toBeUndefined();
    expect(matchSource(GDI, MAIN, () => [display(undefined, 0, 1920)])).toBeUndefined();
    expect(matchSource(GDI, MAIN, () => [...DISPLAYS, display(3, 0, 1920)])).toBeUndefined();
    expect(matchSource(GDI, monitor('40', 5000, 1920), () => DISPLAYS)).toBeUndefined();
    expect(matchSource(GDI, { ...MAIN, rect: null }, never)).toBeUndefined();
    const named = [...GDI, { id: 'screen:3:0', display_id: '10' }];
    expect(matchSource(named, MAIN, never)).toBeUndefined();
  });
});
