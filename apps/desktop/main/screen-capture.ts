import {
  desktopCapturer,
  systemPreferences,
  type DesktopCapturerSource,
  type Session,
  type WebContents,
} from 'electron';
import type { CaptureFailure } from '@remote-desk/protocol';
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

/** The list of the screens may be incomplete for a moment, e.g. after a change of the monitors. */
const ATTEMPTS = 3;
const RETRY_DELAY_MS = 300;

let lastFailure: CaptureFailure | null = null;

/** Why the page could not capture the screen: it only gets an error without a reason. */
export function captureFailure(): CaptureFailure {
  if (
    process.platform === 'darwin' &&
    systemPreferences.getMediaAccessStatus('screen') !== 'granted'
  )
    return 'no-permission';
  return lastFailure ?? 'not-started';
}

async function getSource(
  screenId: string,
  allowed: () => boolean,
): Promise<DesktopCapturerSource | null> {
  for (let attempt = 1; allowed(); attempt++) {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 0, height: 0 },
      });
      const source = findSource(sources, screenId);
      if (source) {
        lastFailure = null;
        return source;
      }
      lastFailure = sources.length ? 'monitor-not-found' : 'no-sources';
    } catch (err) {
      console.error('Screen sources are not available', err);
      lastFailure = 'no-sources';
    }
    if (attempt === ATTEMPTS) break;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  }
  return null;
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

    void getSource(screenId, allowed).then((source) => {
      callback(source && allowed() ? { video: source } : null);
    });
  });
}
