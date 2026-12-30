import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoDirective } from '@jsverse/transloco';
import { parseOtp } from '@remote-desk/protocol';
import type { Contact } from '../../../../shared/contacts';
import { ConnectionSettings } from '../connection/connection-settings';
import { ConnectionService } from '../core/connection.service';
import { formatDeviceId, parseDeviceId } from '../core/device-id';
import { ContactList } from './contact-list';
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
    ContactList,
  ],
  templateUrl: './teacher-home.html',
  styleUrl: './teacher-home.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TeacherHome {
  private readonly connection = inject(ConnectionService);
  protected readonly session = inject(TeacherSession);
  private readonly otpElement = viewChild('otpField', { read: ElementRef<HTMLInputElement> });

  protected readonly idInput = signal(formatDeviceId(this.session.deviceId ?? ''));
  protected readonly otpInput = signal('');
  protected readonly deviceId = computed(() => parseDeviceId(this.idInput()));
  protected readonly otp = computed(() => parseOtp(this.otpInput()));
  private readonly phase = computed(() => this.session.state().phase);
  protected readonly idle = computed(() => this.phase() === 'idle');
  /** The computers are connected, and only the password has to be entered again. */
  protected readonly wrongOtp = computed(() => this.phase() === 'wrong-otp');
  /** The session has not ended because somebody wanted it. */
  protected readonly problem = computed(() => {
    const { endReason } = this.session.state();
    return endReason !== 'student-ended' && endReason !== 'restarting';
  });
  protected readonly canConnect = computed(
    () =>
      this.otp() !== null &&
      (this.wrongOtp() ||
        (this.idle() && this.deviceId() !== null && this.connection.state().status === 'online')),
  );

  constructor() {
    effect(() => {
      const phase = this.phase();
      if (phase !== 'wrong-otp' && phase !== 'idle') return;
      // The password has not been used: the request did not reach the student.
      if (untracked(this.session.state).error) return;
      // Otherwise it is of no use any more.
      untracked(() => this.otpInput.set(''));
      if (phase === 'wrong-otp') setTimeout(() => this.focusOtp());
    });
  }

  protected connect(event: Event): void {
    event.preventDefault();
    const [id, otp] = [this.deviceId(), this.otp()];
    if (!otp || !this.canConnect()) return;
    if (this.wrongOtp()) this.session.retry(otp);
    else if (id) void this.session.connect(id, otp);
  }

  protected choose({ deviceId }: Contact): void {
    this.idInput.set(formatDeviceId(deviceId));
    this.focusOtp();
  }

  private focusOtp(): void {
    this.otpElement()?.nativeElement.focus();
  }
}
