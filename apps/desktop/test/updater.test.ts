import { describe, expect, it, vi } from 'vitest';
import { Updater, type UpdaterOptions } from '../main/updater';

function setup(overrides: Partial<UpdaterOptions> = {}) {
  const options = {
    check: vi.fn(async (): Promise<string | null> => '0.2.0'),
    download: vi.fn(async (onProgress: (percent: number) => void) => {
      onProgress(41.7);
      return 'setup.exe';
    }),
    install: vi.fn(async () => true),
    openPage: null,
    isBusy: () => false,
    onChange: vi.fn(),
    quit: vi.fn(),
    ...overrides,
  };
  return { options, updater: new Updater(options) };
}

describe('Updater', () => {
  it('downloads nothing before the click, then installs and quits', async () => {
    const { options, updater } = setup();
    await updater.check();
    expect(updater.state).toEqual({ status: 'available', version: '0.2.0', manual: false });
    expect(options.download).not.toHaveBeenCalled();

    await updater.install();
    expect(options.onChange).toHaveBeenCalledWith({
      status: 'downloading',
      version: '0.2.0',
      percent: 41,
    });
    expect(options.install).toHaveBeenCalledWith('setup.exe');
    expect(options.quit).toHaveBeenCalledOnce();
  });

  it('stays open when the Windows prompt is refused or the download fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const overrides of [
      { install: async () => false },
      { download: () => Promise.reject(new Error('checksum')) },
    ]) {
      const { options, updater } = setup(overrides);
      await updater.check();
      await updater.install();
      expect(updater.state).toEqual({ status: 'failed', version: '0.2.0' });
      expect(options.quit).not.toHaveBeenCalled();
      await updater.check(); // keeps telling about the failure
      expect(updater.state.status).toBe('failed');
    }
    error.mockRestore();
  });

  it('does not interrupt a session, even one that starts during the download', async () => {
    let busy = true;
    const download = vi.fn(async () => {
      busy = true;
      return 'setup.exe';
    });
    const { options, updater } = setup({ isBusy: () => busy, download });
    await updater.check();
    await updater.install();
    expect(download).not.toHaveBeenCalled();

    busy = false;
    await updater.install();
    expect(options.install).not.toHaveBeenCalled();
    expect(updater.state.status).toBe('available');
  });

  it('only opens the page on macOS', async () => {
    const openPage = vi.fn();
    const { options, updater } = setup({ openPage });
    await updater.check();
    await updater.install();
    expect(openPage).toHaveBeenCalledWith('0.2.0');
    expect(options.download).not.toHaveBeenCalled();
  });

  it('ignores a failed check', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { updater } = setup({ check: () => Promise.reject(new Error('offline')) });
    await updater.check();
    expect(updater.state).toEqual({ status: 'none' });
    warn.mockRestore();
  });
});
