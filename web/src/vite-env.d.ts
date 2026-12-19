/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface HearthShellBridge {
  notify?: (title: string, body: string, link?: string) => void;
  switchServer?: () => void | Promise<void>;
  getServer?: () => string;
  setBackDepth?: (depth: number) => void;
  setMediaAutoplay?: (enabled: boolean) => void;
  takePendingLink?: () => string;
}

interface Window {
  /** HarmonyOS / 通用外壳注入的 JS 接口。 */
  hearthShell?: HearthShellBridge;
  /** Android WebView 外壳按契约注入的接口（兼容大小写）。 */
  HearthShell?: HearthShellBridge;
  /** Local SPA route handoff used by native notification taps. */
  __hearthOpenLink?: (link: string) => void;
  __hearthGoBack?: () => void;
}
