import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import type { FileEntry, FileErrorCode, FileListing } from '@remote-desk/protocol';
import { failureCode } from './file-channel';
import { FileTransfers, type Side } from './file-transfers.service';
import { formatBytes, joinPath } from './format';

type SortKey = 'name' | 'size' | 'modified';

/** One half of the file manager: the files of one computer. */
@Component({
  selector: 'rd-file-panel',
  imports: [MatButtonModule, ScrollingModule, TranslocoDirective],
  templateUrl: './file-panel.html',
  styleUrl: './file-panel.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.active]': 'active()',
    '[class.drop]': 'dropTarget()',
    '(focusin)': 'activated.emit()',
    '(keydown)': 'onKey($event)',
    '(dragover)': 'onDragOver($event)',
    '(dragleave)': 'dropTarget.set(false)',
    '(drop)': 'onDrop($event)',
  },
})
export class FilePanel {
  protected readonly rowHeight = 28;
  protected readonly sortKeys: readonly SortKey[] = ['name', 'size', 'modified'];
  readonly side = input.required<Side>();
  readonly heading = input.required<string>();
  readonly active = input(false);
  /** Something that may be dropped here is being dragged over the window. */
  readonly acceptsDrop = input<(event: DragEvent) => boolean>(() => false);
  readonly activated = output();
  readonly dragged = output();
  readonly dropped = output<DragEvent>();

  private readonly transfers = inject(FileTransfers);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly transloco = inject(TranslocoService);
  private readonly language = toSignal(this.transloco.langChanges$, {
    initialValue: this.transloco.getActiveLang(),
  });
  private readonly viewport = viewChild(CdkVirtualScrollViewport);

  readonly listing = signal<FileListing | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<FileErrorCode | null>(null);
  protected readonly dropTarget = signal(false);
  protected readonly sort = signal<{ key: SortKey; descending: boolean }>({
    key: 'name',
    descending: false,
  });
  protected readonly cursor = signal(0);
  protected readonly selected = signal<ReadonlySet<string>>(new Set());
  /** Where a selection with Shift starts. */
  private anchor = 0;
  private request = 0;

  /** The folder above is the first row and null. */
  protected readonly rows = computed<(FileEntry | null)[]>(() => {
    const listing = this.listing();
    if (!listing) return [];
    if (listing.parent === null) return listing.entries; // the places have their own order
    const { key, descending } = this.sort();
    const collator = new Intl.Collator(this.language(), { numeric: true });
    const direction = descending ? -1 : 1;
    const entries = listing.entries.toSorted((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      const order = key === 'name' ? 0 : (a[key] - b[key]) * direction;
      return order || collator.compare(a.name, b.name) * (key === 'name' ? direction : 1);
    });
    return [null, ...entries];
  });
  protected readonly summary = computed(() => {
    const entries = this.listing()?.entries ?? [];
    const chosen = entries.filter((e) => this.selected().has(e.name));
    const size = (list: FileEntry[]): string =>
      formatBytes(
        list.reduce((sum, e) => sum + e.size, 0),
        this.language(),
      );
    return {
      count: entries.length,
      size: size(entries),
      selected: chosen.length,
      selectedSize: size(chosen),
    };
  });

  constructor() {
    effect(() => {
      const side = this.side();
      untracked(() => void this.open(this.transfers.folders[side]));
    });
    effect(() => {
      const changed = this.transfers.changes[this.side()]();
      if (changed) untracked(() => void this.reload());
    });
  }

  /** Selected entries, or the one under the cursor. */
  chosen(): FileEntry[] {
    const listing = this.listing();
    if (!listing || listing.parent === null) return [];
    const selected = listing.entries.filter((e) => this.selected().has(e.name));
    if (selected.length) return selected;
    const current = this.rows()[this.cursor()];
    return current ? [current] : [];
  }

  pathOf(entry: FileEntry): string {
    const listing = this.listing();
    if (!listing) throw new Error('Nothing is open');
    return entry.path ?? joinPath(listing.path, entry.name, listing.separator);
  }

  focus(): void {
    this.host.querySelector<HTMLElement>('.rows')?.focus();
  }

  async reload(select?: string): Promise<void> {
    const path = this.listing()?.path ?? this.transfers.folders[this.side()];
    const current = select ?? this.rows()[this.cursor()]?.name;
    await this.open(path, current, this.selected());
  }

  /** On an error the folder that is shown now stays. */
  protected async open(
    path: string,
    cursorOn?: string,
    selected: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    const request = ++this.request;
    this.loading.set(true);
    this.error.set(null);
    try {
      const listing = await this.transfers.run(this.side(), { op: 'list', path });
      if (request !== this.request || !listing) return;
      this.listing.set(listing);
      this.transfers.folders[this.side()] = listing.path;
      this.selected.set(new Set(listing.entries.map((e) => e.name).filter((n) => selected.has(n))));
      const index = this.rows().findIndex((row) => row !== null && row.name === cursorOn);
      this.moveTo(Math.max(index, 0));
    } catch (err) {
      if (request === this.request) this.error.set(failureCode(err));
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }

  protected openRow(index: number): void {
    const entry = this.rows()[index];
    if (entry === null) void this.openParent();
    else if (entry?.kind === 'folder') void this.open(this.pathOf(entry));
  }

  protected async openParent(): Promise<void> {
    const listing = this.listing();
    if (!listing || listing.parent === null) return;
    const name = listing.path.split(listing.separator).findLast((part) => part !== '');
    await this.open(listing.parent, name);
  }

  protected sortBy(key: SortKey): void {
    this.sort.update((s) => ({ key, descending: s.key === key && !s.descending }));
  }

  protected onRowDown(index: number, event: MouseEvent): void {
    const name = this.rows()[index]?.name;
    if (event.shiftKey) {
      const [from, to] = [Math.min(this.anchor, index), Math.max(this.anchor, index)];
      this.selectRange(from, to);
    } else if (event.ctrlKey || event.metaKey) {
      if (name !== undefined) this.toggle(name);
      this.anchor = index;
    } else {
      // Keeps the selection when one of the selected rows is about to be dragged.
      if (name === undefined || !this.selected().has(name)) this.selected.set(new Set());
      this.anchor = index;
    }
    this.cursor.set(index);
  }

  protected onDragStart(index: number, event: DragEvent): void {
    if (!this.rows()[index] || this.listing()?.parent === null) return event.preventDefault();
    this.cursor.set(index);
    event.dataTransfer?.setData('text/plain', '');
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
    this.dragged.emit();
  }

  protected onDragOver(event: DragEvent): void {
    if (!this.acceptsDrop()(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    this.dropTarget.set(true);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dropTarget.set(false);
    if (this.acceptsDrop()(event)) this.dropped.emit(event);
  }

  protected onKey(event: KeyboardEvent): void {
    if (!(event.target as HTMLElement).classList.contains('rows')) return;
    const page = Math.max(
      1,
      Math.floor((this.viewport()?.getViewportSize() ?? 0) / this.rowHeight) - 1,
    );
    const cursor = this.cursor();
    const moves: Record<string, number> = {
      ArrowUp: cursor - 1,
      ArrowDown: cursor + 1,
      PageUp: cursor - page,
      PageDown: cursor + page,
      Home: 0,
      End: this.rows().length - 1,
    };
    const target = moves[event.key];
    if (target !== undefined) {
      this.moveTo(target);
      if (event.shiftKey) {
        this.selectRange(
          Math.min(this.anchor, this.cursor()),
          Math.max(this.anchor, this.cursor()),
        );
      } else {
        this.anchor = this.cursor();
      }
    } else if (event.key === 'Enter') {
      this.openRow(cursor);
    } else if (event.key === 'Backspace') {
      void this.openParent();
    } else if (event.key === 'Insert' || event.key === ' ') {
      const name = this.rows()[cursor]?.name;
      if (name !== undefined) this.toggle(name);
      this.moveTo(cursor + 1);
      this.anchor = this.cursor();
    } else if (event.code === 'KeyA' && (event.ctrlKey || event.metaKey)) {
      this.selectRange(0, this.rows().length - 1);
    } else if (event.code === 'KeyR' && (event.ctrlKey || event.metaKey)) {
      void this.reload();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  protected size(entry: FileEntry): string {
    return entry.kind === 'folder' ? '' : formatBytes(entry.size, this.language());
  }

  protected date(entry: FileEntry): string {
    if (!entry.modified) return '';
    return new Intl.DateTimeFormat(this.language(), {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(entry.modified);
  }

  private moveTo(index: number): void {
    const cursor = Math.max(0, Math.min(index, this.rows().length - 1));
    this.cursor.set(cursor);
    const viewport = this.viewport();
    if (!viewport) return;
    const top = cursor * this.rowHeight;
    const offset = viewport.measureScrollOffset();
    const height = viewport.getViewportSize();
    if (top < offset) viewport.scrollToOffset(top);
    else if (top + this.rowHeight > offset + height) {
      viewport.scrollToOffset(top + this.rowHeight - height);
    }
  }

  private toggle(name: string): void {
    this.selected.update((selected) => {
      const next = new Set(selected);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  }

  private selectRange(from: number, to: number): void {
    const names = this.rows().slice(from, to + 1);
    this.selected.set(new Set(names.flatMap((row) => (row ? [row.name] : []))));
  }
}
