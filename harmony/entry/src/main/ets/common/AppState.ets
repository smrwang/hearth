import { STORAGE_WEB_NAV_SEQ } from './AppConfig';

/**
 * In-process state shared by EntryAbility and the two UI pages.
 * Only non-durable routing hints live here; the server URL is persisted in preferences.
 */
export class AppState {
  private static pendingInvite: string = '';
  private static pendingWebLink: string = '';
  private static navigationSequence: number = 0;

  static initialize(): void {
    AppStorage.setOrCreate<number>(STORAGE_WEB_NAV_SEQ, AppState.navigationSequence);
  }

  static setPendingInvite(inviteCode: string): void {
    AppState.pendingInvite = inviteCode;
  }

  static takePendingInvite(): string {
    const value = AppState.pendingInvite;
    AppState.pendingInvite = '';
    return value;
  }

  static clearPendingInvite(): void {
    AppState.pendingInvite = '';
  }

  /**
   * Requests navigation inside the already running Web shell. Increasing a
   * sequence number (in addition to storing the link) lets the page notice
   * repeated clicks on the same notification target.
   */
  static requestWebNavigation(link: string): void {
    const target = link.trim();
    if (target.length === 0) {
      return;
    }
    AppState.pendingWebLink = target;
    AppState.navigationSequence += 1;
    AppStorage.setOrCreate<number>(STORAGE_WEB_NAV_SEQ, AppState.navigationSequence);
  }

  static hasPendingWebNavigation(): boolean {
    return AppState.pendingWebLink.length > 0;
  }

  static takePendingWebLink(): string {
    const link = AppState.pendingWebLink;
    AppState.pendingWebLink = '';
    return link;
  }

  static clearPendingNavigation(): void {
    AppState.pendingWebLink = '';
  }
}
