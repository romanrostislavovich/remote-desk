import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { TranslocoDirective } from '@jsverse/transloco';
import { ConnectionSettings } from '../connection/connection-settings';
import { ConnectionService } from '../core/connection.service';
import { DesktopApi } from '../core/desktop-api';
import { formatDeviceId } from '../core/device-id';
import { OtpService } from '../core/otp.service';
import { AdministratorRights } from './administrator-rights';
import { FileActivityList } from './file-activity-list';
import { MacPermissions } from './mac-permissions';
import { StudentSession } from './student-session.service';
import { WindowsService } from './windows-service';

@Component({
  selector: 'rd-student-home',
  imports: [
    MatButtonModule,
    MatCardModule,
    MatCheckboxModule,
    TranslocoDirective,
    ConnectionSettings,
    MacPermissions,
    AdministratorRights,
    WindowsService,
    FileActivityList,
  ],
  templateUrl: './student-home.html',
  styleUrl: './student-home.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The user comes back from System Settings.
  host: { '(window:focus)': 'capabilities.reload()' },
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
  protected readonly password = inject(OtpService);
  protected readonly otp = computed(() => {
    const otp = this.password.otp();
    return this.deviceId() && otp ? `${otp.slice(0, 3)} ${otp.slice(3)}` : null;
  });
  /** With one monitor there is nothing to choose. */
  protected readonly selectedScreens = computed(() => {
    const { screens, checkedScreens } = this.session.state();
    return screens.length === 1 ? screens.map(({ id }) => id) : checkedScreens;
  });

  protected readonly capabilities = this.session.capabilities;
  /** macOS would refuse the capture, so the session cannot be allowed yet. */
  protected readonly screenBlocked = computed(
    () => this.capabilities.value()?.missingPermissions.includes('screen') ?? false,
  );
  protected readonly displays = resource({ loader: () => this.desktop.api.getDisplays() });
}
