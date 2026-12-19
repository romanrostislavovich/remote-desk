import type { InputEvent } from '@remote-desk/protocol';
import { mapCode, toScreenPosition, WheelAccumulator } from './input-mapping';

/**
 * Never starts again, not even for another monitor: the student drops moves with a lower number.
 */
let sequence = 0;

export interface InputCaptureOptions {
  send: (event: InputEvent) => void;
  swapModifiers: boolean;
  /** Monitor in the picture. */
  screenId: string;
  /** The teacher's computer is a Mac, whose key events have gaps that need a workaround. */
  isMac: boolean;
}

/**
 * Turns mouse and keyboard events over the video into input for the student's computer.
 * Keys are captured only while the video has the focus. Active from construction to `stop()`.
 */
export class InputCapture {
  private readonly abort = new AbortController();
  private readonly wheel = new WheelAccumulator();
  private readonly pressedButtons = new Set<number>();

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly options: InputCaptureOptions,
  ) {
    const { signal } = this.abort;
    // Mouse events rather than pointer events: the latter do not report a second button that is
    // pressed while the first one is held. Moves and releases also count outside of the video.
    video.addEventListener('mousedown', (e) => this.onMouseDown(e), { signal });
    window.addEventListener('mousemove', (e) => this.onMouseMove(e), { signal });
    window.addEventListener('mouseup', (e) => this.onMouseUp(e), { signal });
    video.addEventListener('wheel', (e) => this.onWheel(e), { signal, passive: false });
    video.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    video.addEventListener('keydown', (e) => this.onKey(e, true), { signal });
    video.addEventListener('keyup', (e) => this.onKey(e, false), { signal });
    video.addEventListener('blur', () => this.releaseAll(), { signal });
    video.focus();
  }

  stop(): void {
    this.abort.abort();
    this.releaseAll();
  }

  private releaseAll(): void {
    this.pressedButtons.clear();
    this.options.send({ t: 'release-all' });
  }

  private position(event: MouseEvent, clamp: boolean): { x: number; y: number } | null {
    return toScreenPosition(
      { x: event.clientX, y: event.clientY },
      this.video.getBoundingClientRect(),
      { width: this.video.videoWidth, height: this.video.videoHeight },
      clamp,
    );
  }

  private onMouseDown(event: MouseEvent): void {
    event.preventDefault();
    this.video.focus();
    const position = this.position(event, false);
    if (!position || event.button > 4) return;
    this.pressedButtons.add(event.button);
    this.options.send({
      t: 'pd',
      b: event.button,
      s: this.options.screenId,
      ...position,
      n: sequence++,
    });
  }

  private onMouseMove(event: MouseEvent): void {
    const dragging = this.pressedButtons.size > 0;
    if (!dragging && event.target !== this.video) return;
    const position = this.position(event, dragging);
    if (position)
      this.options.send({ t: 'pm', s: this.options.screenId, ...position, n: sequence++ });
  }

  private onMouseUp(event: MouseEvent): void {
    if (!this.pressedButtons.delete(event.button)) return;
    event.preventDefault();
    const position = this.position(event, true);
    if (position)
      this.options.send({
        t: 'pu',
        b: event.button,
        s: this.options.screenId,
        ...position,
        n: sequence++,
      });
  }

  private onWheel(event: WheelEvent): void {
    event.preventDefault();
    const delta = this.wheel.add(event);
    if (delta) this.options.send({ t: 'wh', ...delta });
  }

  private onKey(event: KeyboardEvent, down: boolean): void {
    event.preventDefault();
    event.stopPropagation();
    if (!event.code) return; // virtual keyboards and input methods
    const { send, isMac, swapModifiers } = this.options;
    const code = mapCode(event.code, swapModifiers);

    if (isMac && event.code === 'CapsLock') {
      // A Mac reports one event per toggle: down when it goes on, up when it goes off.
      send({ t: 'kd', code });
      send({ t: 'ku', code });
      return;
    }
    send({ t: down ? 'kd' : 'ku', code });
    // While Cmd is held, a Mac does not report releases of other keys.
    const isModifier = /^(Meta|Control|Alt|Shift)/.test(event.code);
    if (isMac && down && event.metaKey && !isModifier) send({ t: 'ku', code });
  }
}
