import { Injectable, inject, signal } from '@angular/core';
import { DesktopApi } from './desktop-api';

/** The one-time password of this computer (owned by the main process). */
@Injectable({ providedIn: 'root' })
export class OtpService {
  private readonly api = inject(DesktopApi).api;
  private readonly current = signal<string | null>(null);
  readonly otp = this.current.asReadonly();

  constructor() {
    this.api.onOtp((otp) => this.current.set(otp));
    void this.api.getOtp().then((otp) => this.current.set(otp));
  }

  renew(): Promise<void> {
    return this.api.renewOtp();
  }
}
