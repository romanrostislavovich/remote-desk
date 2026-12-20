import { app, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { getNativeSystem } from './native';
import { Updater, type UpdaterOptions } from './updater';

const RELEASES = 'https://github.com/romanrostislavovich/remote-desk/releases';
/** Of the NSIS installer made by electron-builder: silent, then start the app again. */
const INSTALLER_PARAMETERS = '--updated /S --force-run';

/** Updates from GitHub Releases; electron-updater compares the SHA-512 of the download. */
export function createUpdater(
  options: Pick<UpdaterOptions, 'isBusy' | 'onChange'>,
): Updater | null {
  if (!app.isPackaged) return null;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  // The first versions are published as pre-releases.
  autoUpdater.allowPrerelease = app.getVersion().startsWith('0.');
  autoUpdater.logger = null;
  // Reported by the failed call as well; without a listener it would be thrown.
  autoUpdater.on('error', () => undefined);
  let onProgress: (percent: number) => void = () => undefined;
  autoUpdater.on('download-progress', ({ percent }) => onProgress(percent));

  return new Updater({
    ...options,
    check: async () => {
      const result = await autoUpdater.checkForUpdates();
      return result?.isUpdateAvailable ? result.updateInfo.version : null;
    },
    download: async (listener) => {
      onProgress = listener;
      const [path] = await autoUpdater.downloadUpdate();
      if (!path) throw new Error('Nothing was downloaded');
      return path;
    },
    // Our own start instead of quitAndInstall: it tells whether the user has agreed.
    install: async (path) =>
      (await getNativeSystem()?.runElevated(path, INSTALLER_PARAMETERS)) ?? false,
    openPage:
      process.platform === 'win32'
        ? null
        : (version) => void shell.openExternal(`${RELEASES}/tag/v${encodeURIComponent(version)}`),
    quit: () => app.quit(),
  });
}
