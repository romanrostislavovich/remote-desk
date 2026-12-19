import { desktopCapturer, screen, type Session, type WebContents } from 'electron';

export interface ScreenCaptureOptions {
  /** The only page that may capture, or null. */
  contents: () => WebContents | null;
  /** Asked on every request: consent given and indicators visible. */
  isAllowed: () => boolean;
}

/**
 * Wires `getDisplayMedia()` of the renderer to the primary monitor and denies every other
 * permission, except what the teacher's viewer needs in full screen.
 */
export function setupPermissions(session: Session, options: ScreenCaptureOptions): void {
  session.setPermissionRequestHandler((contents, permission, callback) => {
    if (contents !== options.contents()) return callback(false);
    // Keyboard lock lets the teacher send Alt+Tab, Win and Esc from full screen.
    if (permission === 'fullscreen' || permission === 'keyboardLock') return callback(true);
    callback(permission === 'display-capture' && options.isAllowed());
  });

  session.setDisplayMediaRequestHandler((request, callback) => {
    const allowed = (): boolean =>
      options.isAllowed() && request.frame === options.contents()?.mainFrame;
    if (!allowed()) return callback(null);

    void desktopCapturer
      .getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then((sources) => {
        const primaryId = String(screen.getPrimaryDisplay().id);
        // display_id may be empty on some systems; with one source there is nothing to choose.
        const source =
          sources.find((s) => s.display_id === primaryId) ??
          (sources.length === 1 ? sources[0] : undefined);
        callback(source && allowed() ? { video: source } : null);
      })
      .catch((err: unknown) => {
        console.error('Screen sources are not available', err);
        callback(null);
      });
  });
}
