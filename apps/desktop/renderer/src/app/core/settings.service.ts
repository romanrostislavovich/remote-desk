import { Injectable, inject, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { parseSettings, type Settings, type SettingsPatch } from '../../../../shared/settings';
import { DesktopApi } from './desktop-api';

@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly desktop = inject(DesktopApi);
  private readonly transloco = inject(TranslocoService);

  private readonly state = signal<Settings>(parseSettings({}));
  readonly settings = this.state.asReadonly();

  async init(): Promise<void> {
    this.apply(await this.desktop.api.getSettings());
  }

  async update(patch: SettingsPatch): Promise<void> {
    this.apply(await this.desktop.api.updateSettings(patch));
  }

  private apply(settings: Settings): void {
    this.state.set(settings);
    this.transloco.setActiveLang(settings.language);
    document.documentElement.lang = settings.language;
  }
}
