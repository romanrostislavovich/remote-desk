import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoDirective } from '@jsverse/transloco';
import { ConnectionSettings } from '../connection/connection-settings';
import { ConnectionService } from '../core/connection.service';
import { parseDeviceId } from '../core/device-id';
import { TeacherSession } from './teacher-session.service';

@Component({
  selector: 'rd-teacher-home',
  imports: [
    MatButtonModule,
    MatCardModule,
    MatInputModule,
    MatProgressBarModule,
    TranslocoDirective,
    ConnectionSettings,
  ],
  templateUrl: './teacher-home.html',
  styleUrl: './teacher-home.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TeacherHome {
  private readonly connection = inject(ConnectionService);
  protected readonly session = inject(TeacherSession);

  protected readonly idInput = signal('');
  protected readonly deviceId = computed(() => parseDeviceId(this.idInput()));
  protected readonly idle = computed(() => this.session.state().phase === 'idle');
  protected readonly canConnect = computed(
    () => this.idle() && this.deviceId() !== null && this.connection.state().status === 'online',
  );

  protected connect(event: Event): void {
    event.preventDefault();
    const id = this.deviceId();
    if (id && this.canConnect()) void this.session.connect(id);
  }
}
