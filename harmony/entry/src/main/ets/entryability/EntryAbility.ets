import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { BusinessError } from '@kit.BasicServicesKit';
import { AppState } from '../common/AppState';
import { NotificationService } from '../common/NotificationService';
import { SettingsStore } from '../common/SettingsStore';

export default class EntryAbility extends UIAbility {
  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    AppState.initialize();
    this.consumeNavigationFromWant(want);
  }

  onNewWant(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    this.consumeNavigationFromWant(want);
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    try {
      const mainWindow = windowStage.getMainWindowSync();
      mainWindow.setWindowBackgroundColor('#F6F3F0');
      mainWindow.setWindowSystemBarProperties({
        statusBarColor: '#F6F3F0',
        navigationBarColor: '#F6F3F0',
        statusBarContentColor: '#201916',
        navigationBarContentColor: '#201916'
      }).catch((error: BusinessError) => {
        console.error(`Hearth: setWindowSystemBarProperties failed: ${JSON.stringify(error)}`);
      });
    } catch (error) {
      console.error(`Hearth: window setup failed: ${JSON.stringify(error)}`);
    }

    SettingsStore.getServerUrl(this.context).then((serverUrl: string) => {
      const page = serverUrl.length > 0 ? 'pages/BrowserPage' : 'pages/ConnectPage';
      this.loadPage(windowStage, page);
    }).catch((error: BusinessError) => {
      console.error(`Hearth: reading stored server failed: ${JSON.stringify(error)}`);
      this.loadPage(windowStage, 'pages/ConnectPage');
    });
  }

  private consumeNavigationFromWant(want: Want): void {
    const link = this.readStringParameter(want, 'link');
    if (link.length > 0) {
      AppState.requestWebNavigation(link);
    }
  }

  private readStringParameter(want: Want, key: string): string {
    const parameters = want.parameters;
    if (parameters === undefined) {
      return '';
    }
    const value: Object = parameters[key];
    return typeof value === 'string' ? value : '';
  }

  private loadPage(windowStage: window.WindowStage, page: string): void {
    windowStage.loadContent(page, (error: BusinessError) => {
      if (error.code) {
        console.error(`Hearth: loadContent failed for ${page}: code=${error.code}, message=${error.message}`);
        return;
      }
      setTimeout(() => {
        NotificationService.requestPermissionOnce(this.context).catch((permissionError: BusinessError) => {
          console.warn(`Hearth: notification permission request failed: ${JSON.stringify(permissionError)}`);
        });
      }, 600);
    });
  }
}
