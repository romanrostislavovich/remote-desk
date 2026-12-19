import { ChangeDetectionStrategy, Component, inject, type OnInit } from '@angular/core';
import { SessionBanner } from './banner/session-banner';
import { SettingsService } from './core/settings.service';
import { Shell } from './shell/shell';

@Component({
  selector: 'rd-root',
  imports: [SessionBanner, Shell],
  template: `
    @if (isBanner) {
      <rd-session-banner />
    } @else {
      <rd-shell />
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App implements OnInit {
  private readonly settings = inject(SettingsService);
  protected readonly isBanner = new URLSearchParams(location.search).get('view') === 'banner';

  constructor() {
    // The banner window is transparent around the rounded corners.
    if (this.isBanner) document.body.style.background = 'transparent';
  }

  ngOnInit(): void {
    void this.settings.init();
  }
}
