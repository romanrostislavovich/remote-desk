import type { InputEvent } from '@remote-desk/protocol';
import type { Rect } from './banner-position';
import type { NativeInput } from './native';

/**
 * Applies the teacher's input to this computer. The caller checks the permission for every event;
 * this class knows what is pressed, so that nothing stays pressed when control ends.
 */
export class InputController {
  private readonly keys = new Set<string>();
  private readonly buttons = new Set<number>();
  private lastSequence = -1;
  private position = { x: 0, y: 0 };
  private failed = false;

  constructor(
    private readonly native: () => NativeInput | null,
    /** A monitor in the coordinates of the OS input API; null if it is not the shown one. */
    private readonly screenRect: (id: string) => Rect | null,
  ) {}

  handle(event: InputEvent): void {
    const native = this.native();
    if (!native) return;
    this.guard(() => {
      switch (event.t) {
        case 'pm':
          // Moves travel on an unordered channel: one that is older than a click must not undo it.
          if (event.n <= this.lastSequence) return;
          if (!this.moveTo(event)) return;
          native.pointerMove(this.position.x, this.position.y);
          break;
        case 'pd':
          if (!this.moveTo(event)) return;
          this.buttons.add(event.b);
          native.pointerButton(event.b, true, this.position.x, this.position.y);
          break;
        case 'pu':
          if (!this.moveTo(event) || !this.buttons.delete(event.b)) return;
          native.pointerButton(event.b, false, this.position.x, this.position.y);
          break;
        case 'wh':
          native.wheel(event.dx, event.dy);
          break;
        case 'kd':
          this.keys.add(event.code);
          native.key(event.code, true);
          break;
        case 'ku':
          if (this.keys.delete(event.code)) native.key(event.code, false);
          break;
        case 'release-all':
          this.releaseAll();
          break;
      }
    });
  }

  /** Releases everything the teacher holds down. */
  releaseAll(): void {
    const native = this.native();
    const keys = [...this.keys];
    const buttons = [...this.buttons];
    this.keys.clear();
    this.buttons.clear();
    if (!native) return;
    for (const code of keys) this.guard(() => native.key(code, false));
    for (const b of buttons) {
      this.guard(() => native.pointerButton(b, false, this.position.x, this.position.y));
    }
  }

  /** Control is over: release everything and be ready for another session. */
  reset(): void {
    this.releaseAll();
    this.lastSequence = -1;
    this.failed = false;
  }

  /** False if the event was made for a picture of another monitor. */
  private moveTo({ s, x, y, n }: { s: string; x: number; y: number; n: number }): boolean {
    const rect = this.screenRect(s);
    if (!rect) return false;
    this.lastSequence = Math.max(this.lastSequence, n);
    this.position = {
      x: rect.x + Math.min(Math.floor(x * rect.width), rect.width - 1),
      y: rect.y + Math.min(Math.floor(y * rect.height), rect.height - 1),
    };
    return true;
  }

  /** The OS may refuse input (UAC prompt, lock screen). That must not break the session. */
  private guard(action: () => void): void {
    try {
      action();
    } catch (err) {
      if (!this.failed) console.error('Input injection failed', err);
      this.failed = true;
    }
  }
}
