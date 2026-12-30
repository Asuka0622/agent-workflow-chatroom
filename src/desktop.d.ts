export interface DesktopApi {
  isDesktop: boolean;
  pickFolder: (defaultPath?: string) => Promise<string | null>;
  openDataDir: () => Promise<boolean>;
  getInfo: () => Promise<{ isDesktop: boolean; version: string; dataDir: string }>;
  /** the shared browser panel (desktop only) */
  browser?: SharedBrowserApi;
  /** Skydive floating voice command bar (desktop only) */
  skydive?: {
    openVoiceBar: () => Promise<boolean>;
    hideVoiceBar: () => Promise<boolean>;
    resizeVoiceBar?: (height: number) => Promise<boolean>;
    onSummon: (cb: () => void) => () => void;
  };
}

export interface SharedBrowserState {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface SharedBrowserApi {
  setBounds: (b: { x: number; y: number; width: number; height: number; visible: boolean }) => void;
  navigate: (url: string) => Promise<void>;
  back: () => Promise<void>;
  forward: () => Promise<void>;
  reload: () => Promise<void>;
  requestState: () => Promise<boolean>;
  onState: (cb: (s: SharedBrowserState) => void) => () => void;
  onReveal: (cb: () => void) => () => void;
}

declare global {
  interface Window {
    desktopApi?: DesktopApi;
  }
}

export {};
