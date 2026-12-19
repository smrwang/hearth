import { common, Want, WantAgent, wantAgent } from '@kit.AbilityKit';
import { notificationManager } from '@kit.NotificationKit';
import {
  ABILITY_NAME,
  BUNDLE_NAME,
  MODULE_NAME
} from './AppConfig';
import { SettingsStore } from './SettingsStore';

/**
 * Local Notification Kit integration. Notifications are delivered while the
 * process is alive; Push Kit delivery for a killed app is intentionally out of
 * scope for this thin-shell milestone.
 */
export class NotificationService {
  private static slotRequested: boolean = false;
  private static nextId: number = 1000;

  static async requestPermissionOnce(context: common.UIAbilityContext): Promise<void> {
    try {
      if (await SettingsStore.hasRequestedNotificationPermission(context)) {
        return;
      }

      let enabled = false;
      try {
        enabled = await notificationManager.isNotificationEnabled();
      } catch (error) {
        console.warn(`Hearth: notification state query failed: ${JSON.stringify(error)}`);
      }

      if (!enabled) {
        try {
          await notificationManager.requestEnableNotification(context);
        } catch (error) {
          // A declined prompt is a normal user outcome; do not ask again this install.
          console.warn(`Hearth: notification permission was not enabled: ${JSON.stringify(error)}`);
        }
      }
    } catch (error) {
      console.error(`Hearth: notification permission check failed: ${JSON.stringify(error)}`);
    } finally {
      try {
        await SettingsStore.markNotificationPermissionRequested(context);
      } catch (error) {
        console.error(`Hearth: notification preference write failed: ${JSON.stringify(error)}`);
      }
    }
  }

  private static allocateId(): number {
    NotificationService.nextId += 1;
    if (NotificationService.nextId >= 2000000000) {
      NotificationService.nextId = 1001;
    }
    return NotificationService.nextId;
  }

  private static sanitizeTitle(title: string): string {
    const value = title.trim();
    if (value.length === 0) {
      return 'Hearth';
    }
    return value.length > 100 ? value.slice(0, 100) : value;
  }

  private static sanitizeBody(body: string): string {
    const value = body.trim();
    if (value.length === 0) {
      return '你有新的消息';
    }
    return value.length > 500 ? value.slice(0, 500) : value;
  }

  private static normalizeLink(link: string): string {
    const value = link.trim();
    return value.length > 800 ? value.slice(0, 800) : value;
  }

  private static async ensureSlot(): Promise<void> {
    if (NotificationService.slotRequested) {
      return;
    }
    NotificationService.slotRequested = true;
    try {
      await notificationManager.addSlot(notificationManager.SlotType.SOCIAL_COMMUNICATION);
    } catch (error) {
      // The slot may already exist; publishing can still succeed.
      console.warn(`Hearth: addSlot did not complete: ${JSON.stringify(error)}`);
    }
  }

  static async show(
    context: common.UIAbilityContext,
    title: string,
    body: string,
    link: string
  ): Promise<void> {
    // 用户可能拒过一次权限；在真正要发通知时再确认一次，未开启则重新请求。
    try {
      let enabled = await notificationManager.isNotificationEnabled();
      if (!enabled) {
        try {
          await notificationManager.requestEnableNotification(context);
        } catch (error) {
          console.warn(`Hearth: requestEnableNotification failed: ${JSON.stringify(error)}`);
        }
        enabled = await notificationManager.isNotificationEnabled();
      }
      if (!enabled) {
        console.warn('Hearth: notification permission is disabled; skip publishing.');
        return;
      }
    } catch (error) {
      console.warn(`Hearth: notification state check failed: ${JSON.stringify(error)}`);
    }

    await NotificationService.ensureSlot();

    const id = NotificationService.allocateId();
    const safeTitle = NotificationService.sanitizeTitle(title);
    const safeBody = NotificationService.sanitizeBody(body);
    const safeLink = NotificationService.normalizeLink(link);

    const launchWant: Want = {
      bundleName: BUNDLE_NAME,
      moduleName: MODULE_NAME,
      abilityName: ABILITY_NAME,
      parameters: { 'link': safeLink }
    };
    const agentInfo: wantAgent.WantAgentInfo = {
      wants: [launchWant],
      actionType: wantAgent.OperationType.START_ABILITY,
      requestCode: id,
      actionFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG]
    };
    const agent: WantAgent = await wantAgent.getWantAgent(agentInfo);

    const request: notificationManager.NotificationRequest = {
      id: id,
      content: {
        notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
        normal: {
          title: safeTitle,
          text: safeBody,
          additionalText: 'Hearth'
        }
      },
      notificationSlotType: notificationManager.SlotType.SOCIAL_COMMUNICATION,
      wantAgent: agent,
      tapDismissed: true,
      badgeNumber: 1
    };

    await notificationManager.publish(request);
  }
}
