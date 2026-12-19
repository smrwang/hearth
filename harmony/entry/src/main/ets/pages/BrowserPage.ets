import {
  abilityAccessCtrl,
  common,
  PermissionRequestResult,
  Permissions,
  Want
} from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { picker } from '@kit.CoreFileKit';
import { webview } from '@kit.ArkWeb';
import { AppState } from '../common/AppState';
import { originOfUrl } from '../common/ConnectionParser';
import { HearthBridge } from '../common/HearthBridge';
import { NotificationService } from '../common/NotificationService';
import { SettingsStore } from '../common/SettingsStore';

const LOCAL_APP_ORIGIN: string = 'https://appassets.harmony.invalid';

@Entry
@Component
struct BrowserPage {
  @State startUrl: string = '';
  @State pageReady: boolean = false;
  @State loading: boolean = false;
  @State errorVisible: boolean = false;
  @State pageError: string = '';
  @StorageLink('webNavigationSeq') @Watch('onNavigationSignal') navigationSequence: number = 0;
  @State allowAutoplay: boolean = false;

  private controller: webview.WebviewController = new webview.WebviewController();
  private serverUrl: string = '';
  private webReady: boolean = false;
  private webBackDepth: number = 0;
  private abilityContext: common.UIAbilityContext | null = null;
  private bridge: HearthBridge = new HearthBridge(
    (title: string, body: string, link: string) => {
      this.handleNotify(title, body, link);
    },
    () => {
      this.handleSwitchServer();
    },
    () => this.serverUrl,
    (depth: number) => {
      this.webBackDepth = depth;
    },
    (enabled: boolean) => {
      this.allowAutoplay = enabled;
    },
    () => this.takePendingLinkFromBridge()
  );

  aboutToAppear(): void {
    this.bootstrap();
  }

  private getAbilityContext(): common.UIAbilityContext {
    if (this.abilityContext === null) {
      this.abilityContext = getContext(this) as common.UIAbilityContext;
    }
    return this.abilityContext;
  }

  private buildStartUrl(inviteCode: string): string {
    const base = `${LOCAL_APP_ORIGIN}/index.html`;
    if (inviteCode.length > 0) {
      return `${base}#/?invite=${encodeURIComponent(inviteCode)}`;
    }
    return `${base}#/`;
  }

  private bootstrap(): void {
    const context = this.getAbilityContext();
    SettingsStore.getServerUrl(context).then((server: string) => {
      if (server.length === 0) {
        this.goToConnectPage();
        return;
      }
      this.serverUrl = server;
      const invite = AppState.takePendingInvite();
      this.startUrl = this.buildStartUrl(invite);
      this.loading = true;
      this.errorVisible = false;
      this.pageError = '';
      this.pageReady = true;
    }).catch((error: BusinessError) => {
      console.error(`Hearth: reading server failed: ${JSON.stringify(error)}`);
      this.pageError = '读取连接信息失败，请重试或返回连接页重新连接。';
      this.errorVisible = true;
    });
  }

  private goToConnectPage(): void {
    AppState.clearPendingNavigation();
    this.getUIContext().getRouter().replaceUrl({ url: 'pages/ConnectPage' }).catch((error: BusinessError) => {
      console.error(`Hearth: navigate to ConnectPage failed: ${JSON.stringify(error)}`);
      this.pageError = '无法打开连接页，请重试。';
      this.errorVisible = true;
    });
  }

  private retry(): void {
    this.errorVisible = false;
    this.pageError = '';
    if (!this.pageReady) {
      this.bootstrap();
      return;
    }
    this.loading = true;
    try {
      this.controller.loadUrl(this.startUrl);
    } catch (error) {
      this.loading = false;
      this.pageError = '页面暂时无法重新加载，请更换服务器或稍后再试。';
      this.errorVisible = true;
      console.error(`Hearth: retry load failed: ${JSON.stringify(error)}`);
    }
  }

  private showToast(message: string): void {
    try {
      this.getUIContext().getPromptAction().showToast({ message: message, duration: 2500 });
    } catch (error) {
      console.warn(`Hearth: showToast failed: ${JSON.stringify(error)}`);
    }
  }

  private isAllowedOrigin(origin: string): boolean {
    const serverOrigin = originOfUrl(this.serverUrl);
    if (origin === serverOrigin) {
      return true;
    }
    if (serverOrigin.startsWith('http://')) {
      const upgraded = `https://${serverOrigin.slice('http://'.length)}`;
      return origin === upgraded;
    }
    return false;
  }

  private resolveWebLink(link: string): string {
    const trimmed = link.trim();
    if (trimmed.length === 0) {
      return '';
    }
    const lowered = trimmed.toLowerCase();
    if (lowered.startsWith('http://') || lowered.startsWith('https://')) {
      const origin = originOfUrl(trimmed);
      if (origin.length > 0 && this.isAllowedOrigin(origin)) {
        return trimmed;
      }
      return '';
    }
    if (trimmed.startsWith('#')) {
      return `${this.serverUrl}${trimmed}`;
    }
    if (trimmed.startsWith('/')) {
      return `${this.serverUrl}${trimmed}`;
    }
    return `${this.serverUrl}/${trimmed}`;
  }

  private takePendingLinkFromBridge(): string {
    if (!AppState.hasPendingWebNavigation()) {
      return '';
    }
    const link = AppState.takePendingWebLink().trim();
    if (link.length === 0) {
      return '';
    }
    const lowered = link.toLowerCase();
    if (lowered.startsWith('http://') || lowered.startsWith('https://')) {
      const origin = originOfUrl(link);
      if (origin.length > 0 && origin !== originOfUrl(this.serverUrl)) {
        this.openExternalUrl(link);
        return '';
      }
    }
    return link;
  }

  private consumePendingNavigation(): void {
    if (!this.webReady || !AppState.hasPendingWebNavigation()) {
      return;
    }
    const link = AppState.takePendingWebLink().trim();
    if (link.length === 0) {
      return;
    }
    const lowered = link.toLowerCase();
    if (lowered.startsWith('http://') || lowered.startsWith('https://')) {
      const origin = originOfUrl(link);
      if (origin.length > 0 && origin !== originOfUrl(this.serverUrl)) {
        this.openExternalUrl(link);
        return;
      }
    }
    try {
      // Hand relative routes to the local SPA's router without reloading the
      // document. A short retry covers the gap between page end and hydration.
      const quoted = JSON.stringify(link);
      this.controller.runJavaScript(`(function () {
        var link = ${quoted};
        var attempts = 0;
        function deliver() {
          try {
            if (typeof window.__hearthOpenLink === 'function') {
              window.__hearthOpenLink(link);
              return;
            }
          } catch (error) {}
          if (attempts++ < 10) {
            window.setTimeout(deliver, 200);
          }
        }
        deliver();
      })();`);
    } catch (error) {
      this.pageError = '无法打开通知中的页面，请稍后重试。';
      this.errorVisible = true;
      console.error(`Hearth: notification navigation failed: ${JSON.stringify(error)}`);
    }
  }

  private onNavigationSignal(): void {
    if (this.webReady) {
      this.consumePendingNavigation();
    }
  }

  private handleNotify(title: string, body: string, link: string): void {
    NotificationService.show(this.getAbilityContext(), title, body, link).catch((error: BusinessError) => {
      console.error(`Hearth: publish notification failed: code=${error.code}, message=${error.message}`);
      this.showToast('发送通知失败，请在系统设置中允许 Hearth 发送通知。');
    });
  }

  private handleSwitchServer(): void {
    // Defer leaving the page until the current ArkWeb callback has unwound.
    setTimeout(() => {
      this.goToConnectPage();
    }, 0);
  }

  private handleLoadIntercept(request: WebResourceRequest): boolean {
    if (!request.isMainFrame()) {
      return false;
    }
    const requestUrl = request.getRequestUrl();
    const lowered = requestUrl.toLowerCase();
    if (!lowered.startsWith('http://') && !lowered.startsWith('https://')) {
      return false;
    }
    // The SPA is served by onInterceptRequest from a dedicated https origin.
    // Keep only that local origin in the WebView; every real web link
    // (including Hearth attachments and server pages) goes to the system browser.
    if (lowered.startsWith(`${LOCAL_APP_ORIGIN}/`)) {
      return false;
    }
    this.openExternalUrl(requestUrl);
    return true;
  }

  private openExternalUrl(target: string): void {
    const want: Want = {
      action: 'ohos.want.action.viewData',
      entities: ['entity.system.browsable'],
      uri: target
    };
    this.getAbilityContext().startAbility(want).catch((error: BusinessError) => {
      console.error(`Hearth: opening external link failed: ${JSON.stringify(error)}`);
      this.showToast('没有找到可以打开这个链接的应用。');
    });
  }

  private handlePermissionRequest(event: OnPermissionRequestEvent): void {
    const request = event.request;
    const resources = request.getAccessibleResource();

    const requested: Array<Permissions> = [];
    const resourceMap: Array<string> = [];
    if (resources.indexOf(ProtectedResourceType.VIDEO_CAPTURE) >= 0) {
      requested.push('ohos.permission.CAMERA');
      resourceMap.push(ProtectedResourceType.VIDEO_CAPTURE);
    }
    if (resources.indexOf(ProtectedResourceType.AUDIO_CAPTURE) >= 0) {
      requested.push('ohos.permission.MICROPHONE');
      resourceMap.push(ProtectedResourceType.AUDIO_CAPTURE);
    }

    if (requested.length === 0) {
      request.deny();
      return;
    }

    let pageUrl = '';
    try {
      pageUrl = this.controller.getUrl();
    } catch (error) {
      pageUrl = '';
    }
    const localBundledPage = pageUrl.startsWith(`${LOCAL_APP_ORIGIN}/`);
    if (!localBundledPage) {
      const requestOrigin = originOfUrl(request.getOrigin());
      const pageOrigin = originOfUrl(pageUrl);
      if (requestOrigin.length === 0 || (pageOrigin.length > 0 && requestOrigin !== pageOrigin)) {
        request.deny();
        this.showToast('仅允许当前站点使用相机和麦克风。');
        return;
      }
    }

    const manager = abilityAccessCtrl.createAtManager();
    manager.requestPermissionsFromUser(this.getAbilityContext(), requested)
      .then((result: PermissionRequestResult) => {
        const granted: Array<string> = [];
        for (let index = 0; index < requested.length; index += 1) {
          if (result.authResults[index] === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED) {
            granted.push(resourceMap[index]);
          }
        }
        if (granted.length > 0) {
          request.grant(granted);
        }
        if (granted.length === 0) {
          request.deny();
          this.showToast('需要相机和麦克风权限才能进行音视频通话，请在系统设置中开启。');
        } else if (granted.length < requested.length) {
          this.showToast('部分权限未开启，站点可能无法使用完整的通话功能。');
        }
      })
      .catch((error: BusinessError) => {
        console.error(`Hearth: runtime permission request failed: ${JSON.stringify(error)}`);
        request.deny();
        this.showToast('申请相机或麦克风权限失败，请重试。');
      });
  }

  private localResourceResponse(requestUrl: string): WebResourceResponse | null {
    if (!requestUrl.startsWith(`${LOCAL_APP_ORIGIN}/`)) {
      return null;
    }
    let path = requestUrl.slice(LOCAL_APP_ORIGIN.length + 1);
    const query = path.indexOf('?');
    if (query >= 0) {
      path = path.slice(0, query);
    }
    const hash = path.indexOf('#');
    if (hash >= 0) {
      path = path.slice(0, hash);
    }
    if (path.length === 0 || path.endsWith('/')) {
      path = 'index.html';
    }
    try {
      return this.rawfileResponse(path);
    } catch (error) {
      // Hash routes have no file extension. Any other missing entry (notably
      // assets/*.js) must fail as 404 instead of receiving index.html.
      if (!path.includes('.')) {
        try {
          return this.rawfileResponse('index.html');
        } catch (ignored) {
        }
      }
      return this.notFoundResponse();
    }
  }

  private rawfileResponse(path: string): WebResourceResponse {
    const response = new WebResourceResponse();
    response.setResponseData($rawfile(path));
    response.setResponseEncoding('utf-8');
    response.setResponseMimeType(this.assetMimeType(path));
    response.setResponseCode(200);
    response.setReasonMessage('OK');
    response.setResponseIsReady(true);
    return response;
  }

  private notFoundResponse(): WebResourceResponse {
    const response = new WebResourceResponse();
    response.setResponseData('Not found');
    response.setResponseEncoding('utf-8');
    response.setResponseMimeType('text/plain');
    response.setResponseCode(404);
    response.setReasonMessage('Not Found');
    response.setResponseIsReady(true);
    return response;
  }

  private assetMimeType(path: string): string {
    const slash = path.lastIndexOf('/');
    const name = slash >= 0 ? path.slice(slash + 1) : path;
    const dot = name.lastIndexOf('.');
    const extension = dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
    if (extension === 'html' || extension === 'htm') return 'text/html';
    if (extension === 'js' || extension === 'mjs') return 'text/javascript';
    if (extension === 'css') return 'text/css';
    if (extension === 'json' || extension === 'map') return 'application/json';
    if (extension === 'svg') return 'image/svg+xml';
    if (extension === 'png') return 'image/png';
    if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
    if (extension === 'webp') return 'image/webp';
    if (extension === 'gif') return 'image/gif';
    if (extension === 'ico') return 'image/x-icon';
    if (extension === 'woff') return 'font/woff';
    if (extension === 'woff2') return 'font/woff2';
    if (extension === 'ttf') return 'font/ttf';
    return 'application/octet-stream';
  }

  private handleFileSelector(event: OnShowFileSelectorEvent): boolean {
    const mode = event.fileSelector.getMode();
    if (mode === FileSelectorMode.FileOpenFolderMode || mode === FileSelectorMode.FileSaveMode) {
      event.result.handleFileList([]);
      this.showToast('当前客户端仅支持选择文件，不支持文件夹或保存操作。');
      return true;
    }

    try {
      const options: picker.DocumentSelectOptions = new picker.DocumentSelectOptions();
      options.selectMode = picker.DocumentSelectMode.FILE;
      options.maxSelectNumber = mode === FileSelectorMode.FileOpenMultipleMode ? 20 : 1;
      const documentPicker = new picker.DocumentViewPicker(this.getAbilityContext());
      documentPicker.select(options).then((uris: Array<string>) => {
        event.result.handleFileList(uris);
      }).catch((error: BusinessError) => {
        console.info(`Hearth: file picker closed without a selection: code=${error.code}`);
        try {
          event.result.handleFileList([]);
        } catch (resultError) {
          console.warn(`Hearth: file selection result failed: ${JSON.stringify(resultError)}`);
        }
      });
    } catch (error) {
      console.error(`Hearth: opening document picker failed: ${JSON.stringify(error)}`);
      event.result.handleFileList([]);
      this.showToast('暂时无法打开文件选择器。');
    }
    return true;
  }

  onBackPress(): boolean {
    if (this.webReady) {
      try {
        if (this.webBackDepth > 0) {
          this.controller.runJavaScript('window.__hearthGoBack && window.__hearthGoBack()');
          return true;
        }
        if (this.controller.accessBackward()) {
          this.controller.backward();
          return true;
        }
      } catch (error) {
        console.warn(`Hearth: web back failed: ${JSON.stringify(error)}`);
      }
    }
    return false;
  }

  @Builder
  private errorPanel() {
    Column() {
      Image($r('app.media.hearth_icon'))
        .width(64)
        .height(64)
        .borderRadius(18)
        .objectFit(ImageFit.Cover)
      Text('页面没有打开')
        .fontSize(24)
        .fontWeight(FontWeight.Bold)
        .fontColor('#241C1A')
        .margin({ top: 18 })
      Text(this.pageError)
        .fontSize(15)
        .fontColor('#756A66')
        .lineHeight(23)
        .textAlign(TextAlign.Center)
        .margin({ top: 10 })
        .maxLines(5)
        .textOverflow({ overflow: TextOverflow.Ellipsis })

      Button('重试')
        .type(ButtonType.Normal)
        .width('100%')
        .height(50)
        .fontSize(16)
        .fontWeight(FontWeight.Medium)
        .fontColor('#FFFFFF')
        .backgroundColor('#E8453C')
        .borderRadius(16)
        .margin({ top: 26 })
        .onClick(() => {
          this.retry();
        })
      Button('更换服务器')
        .type(ButtonType.Normal)
        .width('100%')
        .height(50)
        .fontSize(16)
        .fontColor('#C93D34')
        .backgroundColor('#FFF0EB')
        .borderRadius(16)
        .margin({ top: 10 })
        .onClick(() => {
          this.goToConnectPage();
        })
    }
    .width('100%')
    .constraintSize({ maxWidth: 420 })
    .padding({ left: 30, right: 30 })
    .justifyContent(FlexAlign.Center)
  }

  build() {
    Stack() {
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor('#F6F3F0')
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])

      if (this.pageReady) {
        Web({ src: this.startUrl, controller: this.controller })
          .width('100%')
          .height('100%')
          .backgroundColor('#F6F3F0')
          .javaScriptAccess(true)
          .domStorageAccess(true)
          .fileAccess(false)
          .cacheMode(CacheMode.Default)
          .mediaPlayGestureAccess(!this.allowAutoplay)
          .javaScriptProxy({
            object: this.bridge,
            name: 'hearthShell',
            methodList: ['notify', 'switchServer', 'getServer', 'setBackDepth', 'setMediaAutoplay', 'takePendingLink'],
            controller: this.controller
          })
          .onPageBegin(() => {
            this.loading = true;
            this.errorVisible = false;
          })
          .onPageEnd(() => {
            this.loading = false;
            this.webReady = true;
          })
          .onErrorReceive((event) => {
            if (event.request.isMainFrame()) {
              this.loading = false;
              this.pageError = '页面加载失败，请检查网络连接或服务器状态后重试。';
              this.errorVisible = true;
              console.error(`Hearth: page load error: ${event.error.getErrorInfo()}`);
            }
          })
          .onHttpErrorReceive((event) => {
            if (event.request.isMainFrame() && event.response.getResponseCode() >= 400) {
              this.loading = false;
              this.pageError = `服务器返回了 HTTP ${event.response.getResponseCode()}，暂时无法显示页面。`;
              this.errorVisible = true;
            }
          })
          .onInterceptRequest((event) => {
            if (!event) {
              return null;
            }
            return this.localResourceResponse(event.request.getRequestUrl());
          })
          .onLoadIntercept((event) => {
            return this.handleLoadIntercept(event.data);
          })
          .onPermissionRequest((event) => {
            this.handlePermissionRequest(event);
          })
          .onShowFileSelector((event) => {
            return this.handleFileSelector(event);
          })
      }

      if (!this.pageReady && !this.errorVisible) {
        Column({ space: 14 }) {
          LoadingProgress()
            .width(40)
            .height(40)
            .color('#E8453C')
          Text('正在准备站点…')
            .fontSize(14)
            .fontColor('#756A66')
        }
        .width('100%')
        .height('100%')
        .justifyContent(FlexAlign.Center)
        .alignItems(HorizontalAlign.Center)
      }

      if (this.errorVisible) {
        Column() {
          this.errorPanel()
        }
        .width('100%')
        .height('100%')
        .backgroundColor('#F6F3F0')
        .justifyContent(FlexAlign.Center)
        .alignItems(HorizontalAlign.Center)
      } else if (this.pageReady && this.loading) {
        Column({ space: 12 }) {
          LoadingProgress()
            .width(32)
            .height(32)
            .color('#E8453C')
          Text('正在打开站点…')
            .fontSize(13)
            .fontColor('#756A66')
        }
        .width(152)
        .height(104)
        .justifyContent(FlexAlign.Center)
        .alignItems(HorizontalAlign.Center)
        .backgroundColor('#F5FFFFFF')
        .borderRadius(22)
        .shadow({ radius: 24, color: '#1F000000', offsetX: 0, offsetY: 8 })
      }
    }
    .width('100%')
    .height('100%')
  }
}
