import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import {
  PREF_NOTIFICATION_REQUESTED,
  PREF_SERVER_URL,
  PREF_STORE_NAME
} from './AppConfig';

/**
 * Persists the chosen server URL in the application's private preferences.
 */
export class SettingsStore {
  private static store: preferences.Preferences | null = null;

  private static async getStore(context: common.Context): Promise<preferences.Preferences> {
    if (SettingsStore.store === null) {
      const options: preferences.Options = { name: PREF_STORE_NAME };
      SettingsStore.store = await preferences.getPreferences(context, options);
    }
    return SettingsStore.store;
  }

  static async getServerUrl(context: common.Context): Promise<string> {
    const store = await SettingsStore.getStore(context);
    const value = await store.get(PREF_SERVER_URL, '');
    return typeof value === 'string' ? value : '';
  }

  static async saveServerUrl(context: common.Context, serverUrl: string): Promise<void> {
    const store = await SettingsStore.getStore(context);
    await store.put(PREF_SERVER_URL, serverUrl);
    await store.flush();
  }

  static async hasRequestedNotificationPermission(context: common.Context): Promise<boolean> {
    const store = await SettingsStore.getStore(context);
    const value = await store.get(PREF_NOTIFICATION_REQUESTED, false);
    return typeof value === 'boolean' ? value : false;
  }

  static async markNotificationPermissionRequested(context: common.Context): Promise<void> {
    const store = await SettingsStore.getStore(context);
    await store.put(PREF_NOTIFICATION_REQUESTED, true);
    await store.flush();
  }
}
