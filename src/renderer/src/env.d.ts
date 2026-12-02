import type { TrainerOverlayApi } from '../../preload/api';

declare global {
  interface Window {
    api: TrainerOverlayApi;
  }
}
