import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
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
  protected readonly info = resource({ loader: () => this.api.getBannerInfo() });

  protected stop(): void {
    void this.api.stopFromBanner();
  }
}
