import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatSelectModule } from '@angular/material/select';
import { MatToolbarModule } from '@angular/material/toolbar';
import { TranslocoDirective } from '@jsverse/transloco';
import { LANGUAGES, type AppMode, type Language } from '../../../../shared/settings';
import { DesktopApi } from '../core/desktop-api';
import { SettingsService } from '../core/settings.service';
import { StudentHome } from '../student/student-home';
import { StudentSession } from '../student/student-session.service';
import { SessionViewer } from '../teacher/session-viewer';
import { TeacherHome } from '../teacher/teacher-home';
import { TeacherSession } from '../teacher/teacher-session.service';
import { UpdateNotice } from './update-notice';

const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', ru: 'Русский', uk: 'Українська' };

@Component({
  selector: 'rd-shell',
  imports: [
    MatToolbarModule,
    MatButtonToggleModule,
    MatSelectModule,
    TranslocoDirective,
    SessionViewer,
    StudentHome,
    TeacherHome,
    UpdateNotice,
  ],
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Shell {
  private readonly settingsService = inject(SettingsService);
  private readonly studentSession = inject(StudentSession);
  private readonly teacherSession = inject(TeacherSession);

  private readonly api = inject(DesktopApi).api;

  protected readonly app = resource({ loader: () => this.api.getAppInfo() });
  protected readonly languages = LANGUAGES.map((code) => ({ code, name: LANGUAGE_NAMES[code] }));
  protected readonly mode = computed(() => this.settingsService.settings().mode);
  protected readonly language = computed(() => this.settingsService.settings().language);

  protected readonly viewing = computed(() => this.teacherSession.state().phase === 'active');
  protected readonly inSession = computed(
    () =>
      this.teacherSession.state().phase !== 'idle' || this.studentSession.state().phase !== 'idle',
  );

  protected setMode(mode: AppMode): void {
    void this.settingsService.update({ mode });
  }

  protected setLanguage(language: Language): void {
    void this.settingsService.update({ language });
  }
}
