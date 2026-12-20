import type { Obstacle } from '@remote-desk/protocol';

export const OBSTACLE_INTERVAL_MS = 300;

/** Notices UAC prompts, the lock screen and administrator windows during a session. */
export class ObstacleWatcher {
  private timer: NodeJS.Timeout | undefined;
  private active = false;
  private current: Obstacle | null = null;

  constructor(
    private readonly read: () => Obstacle | null,
    private readonly onChange: (obstacle: Obstacle | null) => void,
  ) {}

  start(): void {
    this.active = true;
    this.current = null; // tell the new session about one that is there already
    this.timer ??= setInterval(() => this.check(), OBSTACLE_INTERVAL_MS);
  }

  /** Goes on until the obstacle is away: only then can the pressed keys be released. */
  stop(): void {
    this.active = false;
    if (this.current === null) this.clear();
  }

  private check(): void {
    const obstacle = this.read();
    if (obstacle !== this.current) {
      this.current = obstacle;
      this.onChange(obstacle);
    }
    if (!this.active && obstacle === null) this.clear();
  }

  private clear(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }
}
