import { desktopCapturer, type Session, type WebContents } from 'electron';
import { findSource } from './screens';

export interface ScreenCaptureOptions {
  /** The only page that may capture, or null. */
  contents: () => WebContents | null;
  /**
   * The monitor that may be captured, asked on every request. Null unless the consent is given
   * and the indicators are visible.
   */
  screenId: () => string | null;
}

/**
 * Wires `getDisplayMedia()` of the renderer to the monitor chosen by the main process and
 * denies every other permission, except what the teacher's viewer needs in full screen.
 */
export function setupPermissions(session: Session, options: ScreenCaptureOptions): void {
  session.setPermissionRequestHandler((contents, permission, callback) => {
    if (contents !== options.contents()) return callback(false);
    // Keyboard lock lets the teacher send Alt+Tab, Win and Esc from full screen.
    if (permission === 'fullscreen' || permission === 'keyboardLock') return callback(true);
    callback(permission === 'display-capture' && options.screenId() !== null);
  });

  session.setDisplayMediaRequestHandler((request, callback) => {
    const screenId = options.screenId();
    const allowed = (): boolean =>
      options.screenId() === screenId && request.frame === options.contents()?.mainFrame;
    if (screenId === null || !allowed()) return callback(null);

    void desktopCapturer
      .getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then((sources) => {
        const source = findSource(sources, screenId);
        callback(source && allowed() ? { video: source } : null);
      })
      .catch((err: unknown) => {
        console.error('Screen sources are not available', err);
        callback(null);
      });
  });
}
