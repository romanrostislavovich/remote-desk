import { spawn } from 'node:child_process';
import type { Elevation, Obstacle } from '@remote-desk/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ElevationManager,
  parseRestartedFrom,
  restartParameters,
  waitForExit,
} from '../main/elevation';
import { OBSTACLE_INTERVAL_MS, ObstacleWatcher } from '../main/obstacle-watcher';

describe('restart parameters', () => {
  it('keep only what is safe with administrator rights', () => {
    const argv = [
      'RemoteDesk.exe',
      '--remote-debugging-port=9222',
      '--no-sandbox',
      '--profile=second',
      '--dev-url=http://localhost:4200',
      '--fake-input',
      '--force-relay',
      '--restarted-from=1',
      'C:\\evil.js',
    ];
    expect(restartParameters(argv, null, 42)).toBe(
      '--profile=second --force-relay --restarted-from=42',
    );
    expect(restartParameters(argv, 'C:\\app', 42)).toBe(
      'C:\\app --profile=second --dev-url=http://localhost:4200 --fake-input --force-relay --restarted-from=42',
    );
  });

  it.runIf(process.platform === 'win32')('survive spaces, quotes and backslashes', async () => {
    const path = 'C:\\My "data"\\folder \\';
    const line = restartParameters([`--user-data-dir=${path}`], null, 42);
    const child = spawn(
      process.execPath,
      ['-e', '"console.log(JSON.stringify(process.argv.slice(1)))"', '--', line],
      { windowsVerbatimArguments: true, argv0: 'node' },
    );
    let output = '';
    child.stdout.on('data', (data) => (output += data));
    await new Promise((resolve) => child.on('close', resolve));
    expect(JSON.parse(output)).toEqual([`--user-data-dir=${path}`, '--restarted-from=42']);
  });

  it('tell the new instance whom to wait for', async () => {
    expect(parseRestartedFrom(['app', '--restarted-from=42'])).toBe(42);
    for (const arg of ['', '--restarted-from=', '--restarted-from=-1', '--restarted-from=x']) {
      expect(parseRestartedFrom(['app', arg])).toBeNull();
    }
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)']);
    const started = Date.now();
    waitForExit(child.pid!, 300);
    expect(Date.now() - started).toBeGreaterThanOrEqual(290);
    child.kill();
    await new Promise((resolve) => child.on('close', resolve));
    const before = Date.now();
    waitForExit(child.pid!, 5000);
    expect(Date.now() - before).toBeLessThan(1000);
  });
});

describe('ElevationManager', () => {
  function setup(state: Elevation, runElevated: () => Promise<boolean>) {
    const run = vi.fn(runElevated);
    const onRestart = vi.fn();
    const manager = new ElevationManager({
      native: () => ({
        elevation: () => state,
        inputObstacle: () => null,
        runElevated: run,
        runElevatedAndWait: async () => 0,
        serviceState: () => 'not-installed',
      }),
      executable: 'app.exe',
      parameters: () => '--x',
      onRestart,
    });
    return { manager, run, onRestart };
  }

  it('quits only after the student has confirmed the prompt', async () => {
    let answer: (started: boolean) => void = () => undefined;
    const { manager, run, onRestart } = setup(
      'available',
      () => new Promise((resolve) => (answer = resolve)),
    );
    const first = manager.restart();
    expect(await manager.restart()).toBe(false); // one prompt at a time
    answer(false);
    expect(await first).toBe(false);
    expect(onRestart).not.toHaveBeenCalled();

    const second = manager.restart();
    answer(true);
    expect(await second).toBe(true);
    expect(onRestart).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith('app.exe', '--x');
  });

  it('does not ask when there is nothing to gain', async () => {
    for (const state of ['elevated', 'unavailable'] as const) {
      const { manager, run } = setup(state, async () => true);
      expect(await manager.restart()).toBe(false);
      expect(run).not.toHaveBeenCalled();
    }
  });

  it('survives an error of Windows', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { manager, onRestart } = setup('available', () => Promise.reject(new Error('no')));
    expect(await manager.restart()).toBe(false);
    expect(onRestart).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('ObstacleWatcher', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('tells about changes and, after the session, waits until the obstacle is away', () => {
    let now: Obstacle | null = null;
    const seen: (Obstacle | null)[] = [];
    const watcher = new ObstacleWatcher(
      () => now,
      (obstacle) => seen.push(obstacle),
    );
    const tick = () => vi.advanceTimersByTime(OBSTACLE_INTERVAL_MS);
    watcher.start();
    tick();
    expect(seen).toEqual([]);
    now = 'secure-desktop';
    tick();
    tick();
    expect(seen).toEqual(['secure-desktop']);

    watcher.stop();
    tick();
    watcher.start(); // the next session has to know about it too
    tick();
    expect(seen).toEqual(['secure-desktop', 'secure-desktop']);

    watcher.stop();
    now = null;
    tick();
    expect(seen.at(-1)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
