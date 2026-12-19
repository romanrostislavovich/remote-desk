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

/** Server address, display name and (for the teacher) the key, with the connection status. */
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

  protected readonly connection = this.connectionService.state;
  protected readonly isTeacher = computed(() => this.settingsService.settings().mode === 'teacher');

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

  protected setModifierMapping(modifierMapping: ModifierMapping): void {
    void this.settingsService.update({ modifierMapping });
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.urlValid()) return;
    await this.settingsService.update({
      serverUrl: this.serverUrl(),
      displayName: this.displayName(),
    });
    const key = this.teacherKey().trim();
    if (this.isTeacher() && key) {
      await this.connectionService.setTeacherKey(key);
      this.teacherKey.set('');
    }
  }
}
