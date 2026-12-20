import {
  ChangeDetectionStrategy,
  Component,
  afterNextRender,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import type { FileConflict, FileErrorCode, FileOperation } from '@remote-desk/protocol';
import { firstValueFrom } from 'rxjs';
import { DesktopApi } from '../core/desktop-api';
import { failureCode } from './file-channel';
import { FileDialog, type FileDialogData, type FileDialogResult } from './file-dialog';
import { FilePanel } from './file-panel';
import { FileTransfers, type Side, type TransferJob } from './file-transfers.service';
import { formatBytes, formatDuration } from './format';

/** With more files than this an archive is much faster. */
const MANY_FILES = 10_000;

type Command = 'copy' | 'rename' | 'create-folder' | 'delete';

/** Two panels, the teacher's files on the left and the student's on the right. */
@Component({
  selector: 'rd-file-manager',
  imports: [FilePanel, MatButtonModule, MatProgressBarModule, TranslocoDirective],
  templateUrl: './file-manager.html',
  styleUrl: './file-manager.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'onKey($event)', '(dragend)': 'dragSide = null' },
})
export class FileManager {
  readonly studentName = input.required<string>();

  private readonly files = inject(DesktopApi).api.files;
  private readonly dialog = inject(MatDialog);
  private readonly transloco = inject(TranslocoService);
  protected readonly transfers = inject(FileTransfers);
  private readonly local = viewChild.required<FilePanel>('local');
  private readonly remote = viewChild.required<FilePanel>('remote');

  protected readonly activeSide = signal<Side>('local');
  protected readonly error = signal<FileErrorCode | null>(null);
  protected readonly manyFiles = MANY_FILES;
  protected readonly commands: readonly { key: string; command: Command }[] = [
    { key: 'F2', command: 'rename' },
    { key: 'F5', command: 'copy' },
    { key: 'F7', command: 'create-folder' },
    { key: 'F8', command: 'delete' },
  ];
  protected dragSide: Side | null = null;

  protected readonly acceptsLocal = (): boolean => this.dragSide === 'remote';
  protected readonly acceptsRemote = (event: DragEvent): boolean =>
    this.dragSide === 'local' ||
    (this.dragSide === null && (event.dataTransfer?.types.includes('Files') ?? false));

  constructor() {
    afterNextRender(() => this.local().focus());
  }

  protected onKey(event: KeyboardEvent): void {
    const command =
      this.commands.find(({ key }) => key === event.key)?.command ??
      (event.key === 'F6' ? 'rename' : event.key === 'Delete' ? 'delete' : null);
    const inRows = (event.target as HTMLElement).classList.contains('rows');
    if (event.key === 'Tab' && inRows) {
      this.panel(this.activeSide() === 'local' ? 'remote' : 'local').focus();
    } else if (command && inRows) {
      void this.execute(command);
    } else {
      return;
    }
    event.preventDefault();
  }

  protected async execute(command: Command): Promise<void> {
    const side = this.activeSide();
    const panel = this.panel(side);
    const folder = panel.listing();
    const chosen = panel.chosen();
    this.error.set(null);
    if (!folder?.path) return; // the list of places
    panel.focus(); // the command may come from a button

    switch (command) {
      case 'copy':
        await this.copy(
          side,
          chosen.map((entry) => panel.pathOf(entry)),
          chosen.map((entry) => entry.name),
        );
        break;
      case 'create-folder': {
        const name = await this.ask({ kind: 'create-folder' });
        if (name) await this.run(side, { op: 'create-folder', parent: folder.path, name }, name);
        break;
      }
      case 'rename': {
        const [entry] = chosen;
        if (!entry) return;
        const name = await this.ask({ kind: 'rename', name: entry.name });
        if (!name || name === entry.name) break;
        await this.run(side, { op: 'rename', path: panel.pathOf(entry), name }, name);
        break;
      }
      case 'delete': {
        if (!chosen.length) return;
        const names = chosen.map(({ name }) => name);
        const paths = chosen.map((entry) => panel.pathOf(entry));
        const answer = await this.ask({ kind: 'delete', names, onStudent: side === 'remote' });
        if (answer) await this.run(side, { op: 'trash', paths });
        break;
      }
    }
  }

  protected async onDrop(to: Side, event: DragEvent): Promise<void> {
    const from = this.dragSide;
    this.dragSide = null;
    if (from) {
      const panel = this.panel(from);
      const chosen = panel.chosen();
      await this.copy(
        from,
        chosen.map((entry) => panel.pathOf(entry)),
        chosen.map((entry) => entry.name),
      );
    } else if (to === 'remote') {
      const dropped = [...(event.dataTransfer?.files ?? [])];
      const paths = dropped.map((file) => this.files.pathOf(file)).filter((path) => path !== '');
      await this.copy(
        'local',
        paths,
        dropped.map((file) => file.name),
      );
    }
  }

  protected progress({ total, bytes, status }: TransferJob): number {
    if (status === 'done') return 100;
    return total?.bytes ? Math.min(100, (bytes / total.bytes) * 100) : 0;
  }

  protected bytes(value: number): string {
    return formatBytes(value, this.transloco.getActiveLang());
  }

  protected timeLeft({ total, bytes, speed }: TransferJob): string | null {
    return total && speed > 0 ? formatDuration((total.bytes - bytes) / speed) : null;
  }

  private panel(side: Side): FilePanel {
    return side === 'local' ? this.local() : this.remote();
  }

  private async copy(from: Side, sources: string[], names: string[]): Promise<void> {
    const target = this.panel(from === 'local' ? 'remote' : 'local').listing();
    if (!sources.length || !target?.path) return;
    const existing = new Set(target.entries.map(({ name }) => name.toLowerCase()));
    const conflicts = names.filter((name) => existing.has(name.toLowerCase()));
    let conflict: FileConflict = 'keep-both';
    if (conflicts.length) {
      const answer = await this.ask({ kind: 'conflict', names: conflicts });
      if (!answer) return;
      conflict = answer as FileConflict;
    }
    const direction = from === 'local' ? 'upload' : 'download';
    const title = names.length > 1 ? `${names[0]} + ${names.length - 1}` : (names[0] ?? '');
    this.transfers.add({ direction, sources, targetFolder: target.path, conflict }, title);
  }

  private async run(side: Side, operation: FileOperation, select?: string): Promise<void> {
    try {
      await this.transfers.run(side, operation);
    } catch (err) {
      this.error.set(failureCode(err));
    }
    await this.panel(side).reload(select);
  }

  private async ask(data: FileDialogData): Promise<FileDialogResult | undefined> {
    const dialog = this.dialog.open<FileDialog, FileDialogData, FileDialogResult>(FileDialog, {
      data,
      restoreFocus: false,
    });
    const answer = await firstValueFrom(dialog.afterClosed());
    // Right away, not after the operation: by then the user may be in the other panel, and the next
    // key would act on the wrong files.
    this.panel(this.activeSide()).focus();
    return answer;
  }
}
