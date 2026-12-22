import { POINTER_MAX_POINTS, type PointerMessage } from '@remote-desk/protocol';
import { toScreenPosition } from './input-mapping';

/** About 30 dots a second: smooth enough, and little for the control channel. */
const LASER_INTERVAL_MS = 33;
/** Points of a stroke are sent together this often. */
const STROKE_INTERVAL_MS = 50;

type Point = { x: number; y: number };

/** Never starts again within the app, so that two strokes never share an id. */
let strokes = 0;

export interface PointerToolOptions {
  send: (message: PointerMessage) => void;
  /** Monitor in the picture. */
  screenId: string;
  /** Esc: the teacher wants the mouse and the keyboard back. */
  onExit: () => void;
}

/**
 * Instead of input: the mouse over the video shows a laser dot on the student's screen, and
 * dragging with the left button draws a stroke that fades away there. Active until `stop()`.
 */
export class PointerTool {
  private readonly abort = new AbortController();
  private lastLaser = 0;
  /** `last`: sent already, and the start of the next part, so that the parts join. */
  private stroke: { id: number; pending: Point[]; last: Point | null } | null = null;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly options: PointerToolOptions,
  ) {
    const { signal } = this.abort;
    video.addEventListener('pointerdown', (e) => this.onDown(e), { signal });
    video.addEventListener('pointermove', (e) => this.onMove(e), { signal });
    video.addEventListener('pointerup', () => this.endStroke(), { signal });
    video.addEventListener('pointercancel', () => this.endStroke(), { signal });
    video.addEventListener('pointerleave', () => this.hide(), { signal });
    video.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    video.addEventListener(
      'keydown',
      (e) => {
        e.preventDefault();
        if (e.code === 'Escape') options.onExit();
      },
      { signal },
    );
    this.timer = setInterval(() => this.flush(false), STROKE_INTERVAL_MS);
    video.focus();
  }

  stop(): void {
    this.abort.abort();
    clearInterval(this.timer);
    this.endStroke();
    this.options.send({ type: 'pointer.hide' });
  }

  private position(event: PointerEvent): { x: number; y: number } | null {
    return toScreenPosition(
      { x: event.clientX, y: event.clientY },
      this.video.getBoundingClientRect(),
      { width: this.video.videoWidth, height: this.video.videoHeight },
      false,
    );
  }

  private onDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    this.video.focus();
    this.video.setPointerCapture(event.pointerId);
    const position = this.position(event);
    if (!position) return;
    this.endStroke();
    this.stroke = { id: strokes++, pending: [position], last: null };
  }

  private onMove(event: PointerEvent): void {
    const position = this.position(event);
    if (!position) return this.hide();
    if (this.stroke) {
      this.stroke.pending.push(position);
      if (this.stroke.pending.length >= POINTER_MAX_POINTS - 1) this.flush(false);
    }
    const now = performance.now();
    if (now - this.lastLaser < LASER_INTERVAL_MS) return;
    this.lastLaser = now;
    this.options.send({ type: 'pointer.laser', screenId: this.options.screenId, ...position });
  }

  private hide(): void {
    if (this.stroke) return; // the pointer is captured while drawing
    this.options.send({ type: 'pointer.hide' });
  }

  private endStroke(): void {
    this.flush(true);
    this.stroke = null;
  }

  private flush(end: boolean): void {
    const stroke = this.stroke;
    if (!stroke || (stroke.pending.length === 0 && !end)) return;
    const points = stroke.last ? [stroke.last, ...stroke.pending] : stroke.pending;
    if (points.length === 0) return; // nothing was ever drawn
    stroke.pending = [];
    stroke.last = points.at(-1) ?? null;
    this.options.send({
      type: 'pointer.stroke',
      screenId: this.options.screenId,
      stroke: stroke.id,
      points: points.slice(0, POINTER_MAX_POINTS),
      end,
    });
  }
}
