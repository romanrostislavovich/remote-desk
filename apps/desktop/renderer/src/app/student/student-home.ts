import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { MatCardModule } from '@angular/material/card';
import { TranslocoDirective } from '@jsverse/transloco';
import { DesktopApi } from '../core/desktop-api';

@Component({
  selector: 'rd-student-home',
  imports: [MatCardModule, TranslocoDirective],
  templateUrl: './student-home.html',
  styleUrl: './student-home.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentHome {
  private readonly desktop = inject(DesktopApi);

  protected readonly displays = resource({ loader: () => this.desktop.api.getDisplays() });
}
