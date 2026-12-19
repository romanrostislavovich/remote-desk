import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import type { BannerInfo } from '../../../../shared/api';
import { DesktopApi } from '../core/desktop-api';

/** Always-on-top strip on the student's screen; rendered in its own window (`?view=banner`). */
@Component({
  selector: 'rd-session-banner',
  imports: [TranslocoDirective],
  templateUrl: './session-banner.html',
  styleUrl: './session-banner.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SessionBanner {
  private readonly api = inject(DesktopApi).api;
  protected readonly info = signal<BannerInfo | null>(null);

  constructor() {
    this.api.onBannerInfo((info) => this.info.set(info));
    void this.api.getBannerInfo().then((info) => this.info.set(info));
  }

  protected stop(): void {
    void this.api.stopFromBanner();
  }
}
