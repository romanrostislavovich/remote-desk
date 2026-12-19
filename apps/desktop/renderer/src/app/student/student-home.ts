import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { TranslocoDirective } from '@jsverse/transloco';
import { ConnectionSettings } from '../connection/connection-settings';
import { ConnectionService } from '../core/connection.service';
import { DesktopApi } from '../core/desktop-api';
import { formatDeviceId } from '../core/device-id';
import { StudentSession } from './student-session.service';

@Component({
  selector: 'rd-student-home',
  imports: [MatButtonModule, MatCardModule, TranslocoDirective, ConnectionSettings],
  templateUrl: './student-home.html',
  styleUrl: './student-home.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentHome {
  private readonly desktop = inject(DesktopApi);
  private readonly connection = inject(ConnectionService);
  protected readonly session = inject(StudentSession);

  /** Shown only once the server has confirmed it: before that a teacher cannot use it. */
  protected readonly deviceId = computed(() => {
    const { status, deviceId } = this.connection.state();
    return status === 'online' && deviceId ? formatDeviceId(deviceId) : null;
  });
  protected readonly displays = resource({ loader: () => this.desktop.api.getDisplays() });
}
