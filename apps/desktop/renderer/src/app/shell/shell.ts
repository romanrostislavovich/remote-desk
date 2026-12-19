import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatSelectModule } from '@angular/material/select';
import { MatToolbarModule } from '@angular/material/toolbar';
import { TranslocoDirective } from '@jsverse/transloco';
import { LANGUAGES, type AppMode, type Language } from '../../../../shared/settings';
import { SettingsService } from '../core/settings.service';
import { StudentHome } from '../student/student-home';
import { TeacherHome } from '../teacher/teacher-home';

const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', ru: 'Русский', uk: 'Українська' };

@Component({
  selector: 'rd-shell',
  imports: [
    MatToolbarModule,
    MatButtonToggleModule,
    MatSelectModule,
    TranslocoDirective,
    StudentHome,
    TeacherHome,
  ],
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Shell {
  private readonly settingsService = inject(SettingsService);

  protected readonly languages = LANGUAGES.map((code) => ({ code, name: LANGUAGE_NAMES[code] }));
  protected readonly mode = computed(() => this.settingsService.settings().mode);
  protected readonly language = computed(() => this.settingsService.settings().language);

  protected setMode(mode: AppMode): void {
    void this.settingsService.update({ mode });
  }

  protected setLanguage(language: Language): void {
    void this.settingsService.update({ language });
  }
}
