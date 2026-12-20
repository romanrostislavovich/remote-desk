import { describe, expect, it, vi } from 'vitest';
import { InputController } from '../main/input-controller';
import type { NativeInput } from '../main/native';
import {
  mapCode,
  shouldSwapModifiers,
  toScreenPosition,
  WheelAccumulator,
} from '../renderer/src/app/teacher/input-mapping';

function setup(rect = { x: 0, y: 0, width: 1920, height: 1080 }) {
  const calls: unknown[][] = [];
  const native: NativeInput = {
    pointerMove: (...args) => void calls.push(['move', ...args]),
    pointerButton: (...args) => void calls.push(['button', ...args]),
    wheel: (...args) => void calls.push(['wheel', ...args]),
    key: (...args) => calls.push(['key', ...args]) > 0,
  };
  return {
    calls,
    native,
    input: new InputController(
      () => native,
      (id) => (id === '1' ? rect : null),
    ),
  };
}

describe('InputController', () => {
  it('maps the position to pixels, also on a monitor with negative coordinates', () => {
    const { calls, input } = setup({ x: -2560, y: -240, width: 2560, height: 1440 });
    input.handle({ t: 'pm', s: '1', x: 0, y: 0, n: 0 });
    input.handle({ t: 'pm', s: '1', x: 0.5, y: 0.5, n: 1 });
    input.handle({ t: 'pm', s: '1', x: 1, y: 1, n: 2 });
    expect(calls).toEqual([
      ['move', -2560, -240],
      ['move', -1280, 480],
      ['move', -1, 1199],
    ]);
  });

  it('drops a move that arrives after a newer event', () => {
    const { calls, input } = setup();
    input.handle({ t: 'pd', s: '1', b: 0, x: 0.5, y: 0.5, n: 5 });
    input.handle({ t: 'pm', s: '1', x: 0, y: 0, n: 4 });
    expect(calls).toEqual([['button', 0, true, 960, 540]]);
  });

  it('ignores clicks on the picture of another monitor', () => {
    const { calls, input } = setup();
    input.handle({ t: 'pd', b: 0, s: '2', x: 0.5, y: 0.5, n: 9 });
    expect(calls).toEqual([]);
    input.handle({ t: 'pm', s: '1', x: 0, y: 0, n: 1 });
    expect(calls).toHaveLength(1);
  });

  it('releases everything that is pressed, once', () => {
    const { calls, input } = setup();
    input.handle({ t: 'kd', code: 'ControlLeft' });
    input.handle({ t: 'kd', code: 'KeyS' });
    input.handle({ t: 'ku', code: 'KeyS' });
    input.handle({ t: 'pd', s: '1', b: 2, x: 0, y: 0, n: 0 });
    calls.length = 0;
    input.handle({ t: 'release-all' });
    expect(calls).toEqual([
      ['key', 'ControlLeft', false],
      ['button', 2, false, 0, 0],
    ]);
    calls.length = 0;
    input.releaseAll();
    input.handle({ t: 'ku', code: 'ControlLeft' });
    input.handle({ t: 'pu', s: '1', b: 2, x: 0, y: 0, n: 1 });
    expect(calls).toEqual([]);
  });

  it('accepts a new session after reset', () => {
    const { calls, input } = setup();
    input.handle({ t: 'pm', s: '1', x: 0, y: 0, n: 100 });
    input.reset();
    calls.length = 0;
    input.handle({ t: 'pm', s: '1', x: 0, y: 0, n: 0 });
    expect(calls).toHaveLength(1);
  });

  it('survives a refusal of the OS and still releases the other keys', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { native, input } = setup();
    const released: string[] = [];
    native.key = (code, down) => {
      if (code === 'KeyA') throw new Error('blocked');
      if (!down) released.push(code);
      return true;
    };
    input.handle({ t: 'kd', code: 'KeyA' });
    input.handle({ t: 'kd', code: 'KeyB' });
    input.releaseAll();
    expect(released).toEqual(['KeyB']);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });
});

describe('InputController and the places where Windows accepts no input', () => {
  it('does nothing on the secure desktop and releases the keys after it', () => {
    const { calls, input } = setup();
    input.handle({ t: 'kd', code: 'ControlLeft' });
    input.handle({ t: 'kd', code: 'Enter' });
    input.setObstacle('secure-desktop');
    input.handle({ t: 'ku', code: 'Enter' });
    calls.length = 0;
    input.handle({ t: 'kd', code: 'KeyA' });
    input.handle({ t: 'pd', s: '1', b: 0, x: 0, y: 0, n: 0 });
    expect(calls).toEqual([]);
    input.setObstacle(null);
    expect(calls).toEqual([['key', 'Enter', false]]);
    input.releaseAll();
    expect(calls).toContainEqual(['key', 'ControlLeft', false]);
  });

  it('releases what could not be released when the session ended', () => {
    const { calls, input } = setup();
    input.handle({ t: 'pd', s: '1', b: 0, x: 0, y: 0, n: 0 });
    input.setObstacle('secure-desktop');
    input.reset();
    calls.length = 0;
    input.setObstacle(null);
    input.setObstacle(null);
    expect(calls).toEqual([['button', 0, false, 0, 0]]);
  });

  it('still works while an administrator window is active', () => {
    const { calls, input } = setup();
    input.setObstacle('administrator-window');
    input.handle({ t: 'pm', s: '1', x: 0, y: 0, n: 0 });
    expect(calls).toHaveLength(1);
  });
});

describe('toScreenPosition', () => {
  const video = { width: 1920, height: 1080 };
  const element = { left: 100, top: 50, width: 1000, height: 1000 }; // bars above and below

  it('takes the black bars into account', () => {
    expect(toScreenPosition({ x: 600, y: 550 }, element, video, false)).toEqual({ x: 0.5, y: 0.5 });
    expect(toScreenPosition({ x: 600, y: 100 }, element, video, false)).toBeNull();
    expect(toScreenPosition({ x: 600, y: 100 }, element, video, true)).toEqual({ x: 0.5, y: 0 });
  });

  it('gives nothing before the first frame', () => {
    expect(toScreenPosition({ x: 0, y: 0 }, element, { width: 0, height: 0 }, true)).toBeNull();
  });
});

describe('modifiers', () => {
  it('are swapped automatically only between a Mac and a PC', () => {
    expect(shouldSwapModifiers('auto', 'macos', 'windows')).toBe(true);
    expect(shouldSwapModifiers('auto', 'windows', 'macos')).toBe(true);
    expect(shouldSwapModifiers('auto', 'windows', 'windows')).toBe(false);
    expect(shouldSwapModifiers('auto', 'macos', 'macos')).toBe(false);
    expect(shouldSwapModifiers('on', 'windows', 'windows')).toBe(true);
    expect(shouldSwapModifiers('off', 'macos', 'windows')).toBe(false);
  });

  it('change places and leave other keys alone', () => {
    expect(mapCode('MetaLeft', true)).toBe('ControlLeft');
    expect(mapCode('ControlRight', true)).toBe('MetaRight');
    expect(mapCode('KeyC', true)).toBe('KeyC');
    expect(mapCode('MetaLeft', false)).toBe('MetaLeft');
  });
});

describe('WheelAccumulator', () => {
  it('turns a notch into 120 and collects small steps', () => {
    const wheel = new WheelAccumulator();
    expect(wheel.add({ deltaX: 0, deltaY: 100, deltaMode: 0 })).toEqual({ dx: 0, dy: 120 });
    expect(wheel.add({ deltaX: 0, deltaY: -0.5, deltaMode: 0 })).toBeNull();
    expect(wheel.add({ deltaX: 0, deltaY: -0.5, deltaMode: 0 })).toEqual({ dx: 0, dy: -1 });
  });
});
