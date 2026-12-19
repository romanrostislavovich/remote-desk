import { Injectable, inject, signal } from '@angular/core';
import type { ConnectionState } from '../../../../shared/api';
import { DesktopApi } from './desktop-api';

/** State of the connection to the signaling server (owned by the main process). */
@Injectable({ providedIn: 'root' })
export class ConnectionService {
  private readonly api = inject(DesktopApi).api;
  private readonly current = signal<ConnectionState>({
    status: 'connecting',
    error: null,
    deviceId: null,
    hasTeacherKey: false,
  });
  readonly state = this.current.asReadonly();

  constructor() {
    this.api.onConnection((state) => this.current.set(state));
    void this.api.getConnection().then((state) => this.current.set(state));
  }

  setTeacherKey(key: string): Promise<void> {
    return this.api.setTeacherKey(key);
  }
}
