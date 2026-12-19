export type HearthNotifyHandler = (title: string, body: string, link: string) => void;
export type HearthSwitchServerHandler = () => void;
export type HearthGetServerHandler = () => string;
export type HearthBackDepthHandler = (depth: number) => void;
export type HearthAutoplayHandler = (enabled: boolean) => void;
export type HearthPendingLinkHandler = () => string;

/**
 * The object exposed to the Web app as window.hearthShell.
 * ArkWeb invokes notify(title, body, link) and switchServer() on this instance.
 */
export class HearthBridge {
  private notifyHandler: HearthNotifyHandler;
  private switchServerHandler: HearthSwitchServerHandler;
  private getServerHandler: HearthGetServerHandler;
  private backDepthHandler: HearthBackDepthHandler;
  private autoplayHandler: HearthAutoplayHandler;
  private pendingLinkHandler: HearthPendingLinkHandler;

  constructor(
    notifyHandler: HearthNotifyHandler,
    switchServerHandler: HearthSwitchServerHandler,
    getServerHandler: HearthGetServerHandler,
    backDepthHandler: HearthBackDepthHandler,
    autoplayHandler: HearthAutoplayHandler,
    pendingLinkHandler: HearthPendingLinkHandler
  ) {
    this.notifyHandler = notifyHandler;
    this.switchServerHandler = switchServerHandler;
    this.getServerHandler = getServerHandler;
    this.backDepthHandler = backDepthHandler;
    this.autoplayHandler = autoplayHandler;
    this.pendingLinkHandler = pendingLinkHandler;
  }

  notify(title?: string, body?: string, link?: string): void {
    this.notifyHandler(title ?? '', body ?? '', link ?? '');
  }

  switchServer(): void {
    this.switchServerHandler();
  }

  /** Supplies the API base to the bundled SPA (the appassets-like local origin). */
  getServer(): string {
    return this.getServerHandler();
  }

  /** SPA route depth reported by the web app; drives the hardware back key. */
  setBackDepth(depth: number): void {
    const safe = Math.max(0, Math.min(1000, Math.floor(depth)));
    this.backDepthHandler(safe);
  }

  /** Only WebRTC calls may autoplay media; regular message videos stay muted. */
  setMediaAutoplay(enabled: boolean): void {
    this.autoplayHandler(Boolean(enabled));
  }

  /** Pull a pending notification route once the SPA has hydrated. */
  takePendingLink(): string {
    return this.pendingLinkHandler();
  }
}
