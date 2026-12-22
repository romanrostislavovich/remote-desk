import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ServiceChange, ServiceStatus } from '../shared/api';
import type { NativeSystem } from './native';

export const SERVICE_NAME = 'RemoteDeskService';

/** Exit codes of `remote-desk-service.exe install` (see native/service/src/install.rs). */
const NOT_PROTECTED = 2;
/**
 * The program returns once Windows has the change, but a service takes a moment to start or to be
 * deleted; until then the old state would be shown.
 */
const SETTLE_MS = 10_000;
const SETTLE_POLL_MS = 250;

/**
 * The service program of an app installed into Program Files, or null. Windows runs it as SYSTEM,
 * so it is offered only where users cannot replace it; the program checks this again itself.
 */
export function serviceExecutable(options: {
  platform: NodeJS.Platform;
  packaged: boolean;
  appExecutable: string;
  resources: string;
  programFiles: string | undefined;
  exists?: (path: string) => boolean;
}): string | null {
  const { platform, packaged, appExecutable, resources, programFiles } = options;
  if (platform !== 'win32' || !packaged || !programFiles) return null;
  const folder = `${programFiles.replace(/\\+$/, '')}\\`.toLowerCase();
  if (!appExecutable.toLowerCase().startsWith(folder)) return null;
  const executable = join(resources, 'service', 'remote-desk-service.exe');
  return (options.exists ?? existsSync)(executable) ? executable : null;
}

export interface SystemServiceOptions {
  native: () => NativeSystem | null;
  executable: string | null;
  /** How long to wait for the service to start or to go after a change; for tests. */
  settleMs?: number;
}

/** Installs, removes and looks at the RemoteDesk service (ADR-0002, stage 2). */
export class SystemService {
  private changing = false;

  constructor(private readonly options: SystemServiceOptions) {}

  get status(): ServiceStatus {
    const native = this.options.native();
    if (!native || !this.options.executable) return 'unavailable';
    try {
      return native.serviceState(SERVICE_NAME);
    } catch (err) {
      console.error('The service state is unknown', err);
      return 'unavailable';
    }
  }

  /** Windows asks the student for a confirmation. */
  async change(action: 'install' | 'remove'): Promise<ServiceChange> {
    const native = this.options.native();
    const { executable } = this.options;
    if (!native || !executable || this.changing) return { result: 'failed', status: this.status };
    this.changing = true;
    try {
      const code = await native.runElevatedAndWait(
        executable,
        action === 'install' ? 'install' : 'uninstall',
      );
      if (code === NOT_PROTECTED) console.error('The service is not in Program Files');
      const result = code === null ? 'declined' : code === 0 ? 'done' : 'failed';
      if (result === 'done') await this.settle(action === 'install' ? 'running' : 'not-installed');
      return { result, status: this.status };
    } catch (err) {
      console.error(`The service could not be changed (${action})`, err);
      return { result: 'failed', status: this.status };
    } finally {
      this.changing = false;
    }
  }

  private async settle(expected: ServiceStatus): Promise<void> {
    const deadline = Date.now() + (this.options.settleMs ?? SETTLE_MS);
    while (this.status !== expected && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, SETTLE_POLL_MS));
    }
  }
}
