import { ChangeDetectionStrategy, Component, inject, type OnInit } from '@angular/core';
import { SettingsService } from './core/settings.service';
import { Shell } from './shell/shell';

@Component({
  selector: 'rd-root',
  imports: [Shell],
  template: '<rd-shell />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App implements OnInit {
  private readonly settings = inject(SettingsService);

  ngOnInit(): void {
    void this.settings.init();
  }
}
