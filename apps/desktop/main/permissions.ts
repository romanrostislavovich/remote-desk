import { desktopCapturer, shell, systemPreferences } from 'electron';
import type { Capabilities, ServiceStatus, SystemPermission } from '../shared/api';
import type { Elevation } from '@remote-desk/protocol';
import { getNativeInput } from './native';

const isMac = process.platform === 'darwin';

const SETTINGS_PANE: Record<SystemPermission, string> = {
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  input: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
};

/** What this computer can offer to the teacher right now. Only macOS asks the user for it. */
export function getCapabilities(elevation: Elevation, service: ServiceStatus): Capabilities {
  const missing: SystemPermission[] = [];
  if (isMac) {
    if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') missing.push('screen');
    if (!systemPreferences.isTrustedAccessibilityClient(false)) missing.push('input');
  }
  return {
    control: getNativeInput() !== null && !missing.includes('input'),
    missingPermissions: missing,
    elevation,
    service,
  };
}

/** Makes macOS list the app in the right settings pane and opens that pane. */
export async function requestPermission(permission: SystemPermission): Promise<void> {
  if (!isMac) return;
  if (permission === 'input') {
    systemPreferences.isTrustedAccessibilityClient(true);
  } else {
    // There is no API to ask for screen recording; the first attempt to use it adds the app.
    await desktopCapturer
      .getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
      .catch(() => undefined);
  }
  await shell.openExternal(SETTINGS_PANE[permission]);
}
