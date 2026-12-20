/** Frames per second of the track; the pictures themselves come a few times a second. */
const FRAME_RATE = 5;
/** The last picture is drawn again, so that a lost frame does not leave the teacher without one. */
const REPEAT_MS = 1000;

/**
 * The picture of a secure desktop (a UAC prompt) from the RemoteDesk service, as a video track.
 * It is sent instead of the screen capture, which shows nothing there, so the teacher's viewer
 * and input work as usual.
 */
export class SecurePicture {
  private readonly canvas = document.createElement('canvas');
  private readonly context: CanvasRenderingContext2D;
  readonly track: MediaStreamTrack;
  private last: ImageBitmap | null = null;
  private drawing: Promise<void> = Promise.resolve();
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(width: number, height: number) {
    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('No canvas');
    this.context = context;
    this.resize(width, height);
    const track = this.canvas.captureStream(FRAME_RATE).getVideoTracks()[0];
    if (!track) throw new Error('No canvas track');
    track.contentHint = 'text';
    this.track = track;
    this.timer = setInterval(() => this.paint(), REPEAT_MS);
  }

  /** The size of the monitor in physical pixels, like the screen capture. */
  resize(width: number, height: number): void {
    this.canvas.width = width;
    this.canvas.height = height;
    this.paint();
  }

  /** A JPEG from the main process. */
  draw(image: Uint8Array): void {
    this.drawing = this.drawing
      .then(async () => {
        const bitmap = await createImageBitmap(new Blob([image.slice()], { type: 'image/jpeg' }));
        this.last?.close();
        this.last = bitmap;
        this.paint();
      })
      .catch((err: unknown) => console.error('A picture of the secure desktop is broken', err));
  }

  stop(): void {
    clearInterval(this.timer);
    this.track.stop();
    this.last?.close();
    this.last = null;
  }

  private paint(): void {
    const { width, height } = this.canvas;
    if (this.last) {
      this.context.drawImage(this.last, 0, 0, width, height);
    } else {
      this.context.fillStyle = '#000';
      this.context.fillRect(0, 0, width, height);
    }
  }
}
