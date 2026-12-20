import type { Elevation } from '@remote-desk/protocol';
import type { NativeSystem } from './native';

const RESTARTED_FROM = '--restarted-from=';

/**
 * Parameters that the app keeps when it restarts itself as administrator. Anything else is dropped:
 * a switch like `--remote-debugging-port` would let any program control an app with these rights.
 */
const KEPT = [/^--profile=/, /^--user-data-dir=/, /^--force-relay$/];
const KEPT_IN_DEVELOPMENT = [/^--dev-url=/, /^--fake-input$/];

/** The command line for the same app again. `appPath` is null in a packaged app. */
export function restartParameters(
  argv: readonly string[],
  appPath: string | null,
  pid: number,
): string {
  const kept = appPath === null ? KEPT : [...KEPT, ...KEPT_IN_DEVELOPMENT];
  return [
    ...(appPath === null ? [] : [appPath]),
    ...argv.filter((arg) => kept.some((pattern) => pattern.test(arg))),
    `${RESTARTED_FROM}${pid}`,
  ]
    .map(quote)
    .join(' ');
}

/** https://learn.microsoft.com/cpp/c-language/parsing-c-command-line-arguments */
function quote(arg: string): string {
  if (!/[\s"]/.test(arg)) return arg;
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/** The instance that started this one and is about to quit. */
export function parseRestartedFrom(argv: readonly string[]): number | null {
  const pid = Number(
    argv.find((arg) => arg.startsWith(RESTARTED_FROM))?.slice(RESTARTED_FROM.length),
  );
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}

/** Both use the same profile folder, so the new instance must not start before the old one ends. */
export function waitForExit(pid: number, timeoutMs = 15_000): void {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const end = Date.now() + timeoutMs;
  while (isRunning(pid) && Date.now() < end) Atomics.wait(pause, 0, 0, 100);
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export interface ElevationManagerOptions {
  native: () => NativeSystem | null;
  executable: string;
  parameters: () => string;
  /** The new instance has been started: end the session and quit. */
  onRestart: () => void;
}

/** Restarts the app with administrator rights. Windows asks the student for a confirmation. */
export class ElevationManager {
  private restarting = false;

  constructor(private readonly options: ElevationManagerOptions) {}

  get state(): Elevation {
    try {
      return this.options.native()?.elevation() ?? 'unavailable';
    } catch (err) {
      console.error('Administrator rights are unknown', err);
      return 'unavailable';
    }
  }

  /** False if the student has refused the Windows prompt, or if it is not possible. */
  async restart(): Promise<boolean> {
    const native = this.options.native();
    if (this.restarting || !native || this.state !== 'available') return false;
    this.restarting = true;
    try {
      const started = await native.runElevated(this.options.executable, this.options.parameters());
      if (started) this.options.onRestart();
      else this.restarting = false;
      return started;
    } catch (err) {
      console.error('Could not restart as administrator', err);
      this.restarting = false;
      return false;
    }
  }
}
