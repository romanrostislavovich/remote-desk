import type { InputEvent, Obstacle } from '@remote-desk/protocol';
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
  private obstacle: Obstacle | null = null;
  /** Released while Windows did not accept input, so they may still be down for it. */
  private readonly unsureKeys = new Set<string>();
  private readonly unsureButtons = new Set<number>();

  constructor(
    private readonly native: () => NativeInput | null,
    /** A monitor in the coordinates of the OS input API; null if it is not the shown one. */
    private readonly screenRect: (id: string) => Rect | null,
  ) {}

  /** Windows drops input for a UAC prompt, the lock screen and administrator windows. */
  setObstacle(obstacle: Obstacle | null): void {
    this.obstacle = obstacle;
    const native = this.native();
    if (obstacle || !native) return;
    const keys = [...this.unsureKeys].filter((code) => !this.keys.has(code));
    const buttons = [...this.unsureButtons].filter((b) => !this.buttons.has(b));
    this.unsureKeys.clear();
    this.unsureButtons.clear();
    for (const code of keys) this.releaseKey(native, code);
    for (const b of buttons) this.releaseButton(native, b);
  }

  handle(event: InputEvent): void {
    const native = this.native();
    if (!native) return;
    const releases = event.t === 'ku' || event.t === 'pu' || event.t === 'release-all';
    if (this.obstacle === 'secure-desktop' && !releases) return;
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
          this.releaseButton(native, event.b);
          break;
        case 'wh':
          native.wheel(event.dx, event.dy);
          break;
        case 'kd':
          this.keys.add(event.code);
          native.key(event.code, true);
          break;
        case 'ku':
          if (this.keys.delete(event.code)) this.releaseKey(native, event.code);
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
    for (const code of keys) this.releaseKey(native, code);
    for (const b of buttons) this.releaseButton(native, b);
  }

  private releaseKey(native: NativeInput, code: string): void {
    const done = this.guard(() => native.key(code, false));
    if (!done || this.obstacle) this.unsureKeys.add(code);
  }

  private releaseButton(native: NativeInput, button: number): void {
    const { x, y } = this.position;
    const done = this.guard(() => native.pointerButton(button, false, x, y));
    if (!done || this.obstacle) this.unsureButtons.add(button);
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
  private guard(action: () => void): boolean {
    try {
      action();
      return true;
    } catch (err) {
      if (!this.failed) console.error('Input injection failed', err);
      this.failed = true;
      return false;
    }
  }
}
