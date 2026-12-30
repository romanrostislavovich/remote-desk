import { desktopCapturer, screen, type Display } from 'electron';
import type { ScreenInfo } from '@remote-desk/protocol';
import type { ScreenThumbnail } from '../shared/api';
import type { Rect } from './banner-position';
import { matchSource } from './capture-source';
import { getDisplays } from './native';

const THUMBNAIL_SIZE = { width: 320, height: 200 };
const THUMBNAIL_QUALITY = 70;

/** In the coordinates of the OS input API: physical pixels on Windows, points on macOS. */
function inputRect({ bounds }: Display): Rect {
  return process.platform === 'win32' ? screen.dipToScreenRect(null, bounds) : bounds;
}

/** All monitors from left to right. */
export function listScreens(): ScreenInfo[] {
  const primaryId = screen.getPrimaryDisplay().id;
  return screen
    .getAllDisplays()
    .sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y)
    .map((display, index) => {
      const pixels =
        process.platform === 'win32'
          ? inputRect(display)
          : {
              width: Math.round(display.bounds.width * display.scaleFactor),
              height: Math.round(display.bounds.height * display.scaleFactor),
            };
      return {
        id: String(display.id),
        number: index + 1,
        label: display.label.slice(0, 100),
        width: pixels.width,
        height: pixels.height,
        primary: display.id === primaryId,
      };
    });
}

/** Null if the monitor is not connected. */
export function getScreenRect(id: string): Rect | null {
  const display = screen.getAllDisplays().find((d) => String(d.id) === id);
  return display ? inputRect(display) : null;
}

/** Finds the capture source of a monitor. */
export function findSource(
  sources: Electron.DesktopCapturerSource[],
  id: string,
): Electron.DesktopCapturerSource | undefined {
  const monitor = { id, rect: getScreenRect(id), single: screen.getAllDisplays().length === 1 };
  return matchSource(sources, monitor, () => {
    const result = getDisplays();
    return result.available ? result.displays : [];
  });
}

/** Small pictures of the given monitors. The caller checks that they may be shown. */
export async function captureThumbnails(ids: string[]): Promise<ScreenThumbnail[]> {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: THUMBNAIL_SIZE,
  });
  return ids.flatMap((screenId) => {
    const source = findSource(sources, screenId);
    if (!source || source.thumbnail.isEmpty()) return [];
    const jpeg = source.thumbnail.toJPEG(THUMBNAIL_QUALITY).toString('base64');
    return [{ screenId, image: `data:image/jpeg;base64,${jpeg}` }];
  });
}
