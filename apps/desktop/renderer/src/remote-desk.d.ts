import type { RemoteDeskApi } from '../../shared/api';

declare global {
  interface Window {
    /** Present when running inside Electron (see preload/preload.ts). */
    remoteDesk?: RemoteDeskApi;
  }
}
