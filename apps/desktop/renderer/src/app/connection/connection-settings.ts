import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  isInsecureServerUrl,
  ServerUrlSchema,
  type ModifierMapping,
} from '../../../../shared/settings';
import { ConnectionService } from '../core/connection.service';
import { SettingsService } from '../core/settings.service';
import { StudentSession } from '../student/student-session.service';
import { TeacherSession } from '../teacher/teacher-session.service';

/**
 * Server address, display name and (for the teacher) the key, with the connection status.
 * The teacher mode is turned on here too, only together with a name and a key.
 */
@Component({
  selector: 'rd-connection-settings',
  imports: [
    MatButtonModule,
    MatExpansionModule,
    MatInputModule,
    MatSelectModule,
    TranslocoDirective,
  ],
  templateUrl: './connection-settings.html',
  styleUrl: './connection-settings.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConnectionSettings {
  private readonly settingsService = inject(SettingsService);
  private readonly connectionService = inject(ConnectionService);
  private readonly studentSession = inject(StudentSession);
  private readonly teacherSession = inject(TeacherSession);

  protected readonly connection = this.connectionService.state;
  protected readonly isTeacher = computed(() => this.settingsService.settings().mode === 'teacher');
  /** The student has asked for the teacher mode but has not saved the key yet. */
  protected readonly becomingTeacher = signal(false);
  protected readonly inSession = computed(
    () =>
      this.teacherSession.state().phase !== 'idle' || this.studentSession.state().phase !== 'idle',
  );
  protected readonly needsAttention = computed(() => {
    const { status, error } = this.connection();
    return status === 'setup-required' || error === 'BAD_TEACHER_KEY';
  });

  // Editable copies; they follow the saved value when it changes.
  private readonly savedUrl = computed(() => this.settingsService.settings().serverUrl);
  private readonly savedName = computed(() => this.settingsService.settings().displayName);
  protected readonly serverUrl = linkedSignal(() => this.savedUrl());
  protected readonly displayName = linkedSignal(() => this.savedName());
  protected readonly teacherKey = signal('');
  protected readonly modifierMapping = computed(
    () => this.settingsService.settings().modifierMapping,
  );

  protected readonly urlValid = computed(() => ServerUrlSchema.safeParse(this.serverUrl()).success);
  protected readonly insecure = computed(() => isInsecureServerUrl(this.serverUrl()));

  protected readonly canSave = computed(() => {
    if (!this.urlValid()) return false;
    if (!this.becomingTeacher()) return true;
    const hasKey = this.teacherKey().trim() !== '' || this.connection().hasTeacherKey;
    return !this.inSession() && this.displayName().trim() !== '' && hasKey;
  });

  protected cancelTeacher(): void {
    this.becomingTeacher.set(false);
    this.teacherKey.set('');
  }

  /** The key stays on this computer. */
  protected async becomeStudent(): Promise<void> {
    if (this.inSession()) return;
    await this.settingsService.update({ mode: 'student' });
  }

  protected setModifierMapping(modifierMapping: ModifierMapping): void {
    void this.settingsService.update({ modifierMapping });
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.canSave()) return;
    const becomingTeacher = this.becomingTeacher();
    const key = this.teacherKey().trim();
    // Before the mode: the first connection as the teacher already uses the new key.
    if (becomingTeacher && key) await this.connectionService.setTeacherKey(key);
    await this.settingsService.update({
      serverUrl: this.serverUrl(),
      displayName: this.displayName(),
      ...(becomingTeacher ? { mode: 'teacher' } : {}),
    });
    if (!becomingTeacher && this.isTeacher() && key) {
      await this.connectionService.setTeacherKey(key);
    }
    this.cancelTeacher();
  }
}
