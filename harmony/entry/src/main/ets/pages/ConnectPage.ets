import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { scanBarcode, scanCore } from '@kit.ScanKit';
import { APP_VERSION } from '../common/AppConfig';
import { AppState } from '../common/AppState';
import {
  ParsedConnection,
  normalizeServerUrl,
  parseConnectionPayload,
  sanitizeInviteCode
} from '../common/ConnectionParser';
import {
  InstanceInfo,
  InstanceProbe,
  probeInstance,
  ProbeOutcome
} from '../common/InstanceClient';
import { SettingsStore } from '../common/SettingsStore';

const USER_CANCELLED_SCAN: number = 1000500002;

@Entry
@Component
struct ConnectPage {
  @State serverInput: string = 'https://';
  @State busy: boolean = false;
  @State busyLabel: string = '';
  @State errorText: string = '';

  @State probedUrl: string = '';
  @State siteName: string = '';
  @State siteDescription: string = '';
  @State siteVersion: string = '';
  @State registrationCode: string = '';
  @State registrationLabel: string = '';
  @State registrationDetail: string = '';
  @State announcement: string = '';
  @State minVersionNote: string = '';
  @State plainHttp: boolean = false;
  @State inviteDetected: boolean = false;

  private inviteCode: string = '';
  private abilityContext: common.UIAbilityContext | null = null;

  aboutToAppear(): void {
    this.restoreServerInput();
  }

  private getAbilityContext(): common.UIAbilityContext {
    if (this.abilityContext === null) {
      this.abilityContext = getContext(this) as common.UIAbilityContext;
    }
    return this.abilityContext;
  }

  private restoreServerInput(): void {
    const context = this.getAbilityContext();
    SettingsStore.getServerUrl(context).then((saved: string) => {
      if (saved.length > 0 && this.serverInput === 'https://' && !this.busy && this.probedUrl.length === 0) {
        this.serverInput = saved;
      }
    }).catch((error: BusinessError) => {
      console.warn(`Hearth: reading saved server failed: ${JSON.stringify(error)}`);
    });
  }

  private clearProbe(): void {
    this.probedUrl = '';
    this.siteName = '';
    this.siteDescription = '';
    this.siteVersion = '';
    this.registrationCode = '';
    this.registrationLabel = '';
    this.registrationDetail = '';
    this.announcement = '';
    this.minVersionNote = '';
    this.plainHttp = false;
    this.inviteDetected = false;
  }

  private onServerInputChanged(value: string): void {
    this.serverInput = value;
    this.inviteCode = '';
    this.errorText = '';
    this.clearProbe();
  }

  private primaryButtonLabel(): string {
    if (this.busy) {
      return this.busyLabel;
    }
    if (this.probedUrl.length > 0) {
      return this.siteName.length > 0 ? `进入 ${this.siteName}` : '进入站点';
    }
    return '连接';
  }

  private handlePrimaryAction(): void {
    if (this.busy) {
      return;
    }
    if (this.probedUrl.length > 0) {
      this.enterSite();
      return;
    }

    const parsed: ParsedConnection | null = parseConnectionPayload(this.serverInput);
    if (parsed === null) {
      if (this.serverInput.trim().toLowerCase().startsWith('hearth://')) {
        this.errorText = '无法识别这段 Hearth 连接内容，请检查二维码或地址。';
        return;
      }
      this.validateServer(this.inviteCode);
      return;
    }

    // Accept both a directly pasted hearth:// connect payload and a plain
    // http(s) address that carries ?invite=... at its root.
    this.serverInput = parsed.serverUrl;
    const invite = parsed.inviteCode.length > 0 ? parsed.inviteCode : this.inviteCode;
    this.validateServer(invite);
  }

  private scanServerQr(): void {
    if (this.busy) {
      return;
    }
    this.errorText = '';
    this.busy = true;
    this.busyLabel = '正在打开扫码…';
    const options: scanBarcode.ScanOptions = {
      scanTypes: [scanCore.ScanType.QR_CODE],
      enableMultiMode: false,
      enableAlbum: true
    };
    try {
      scanBarcode.startScanForResult(this.getAbilityContext(), options).then((result: scanBarcode.ScanResult) => {
        const parsed: ParsedConnection | null = parseConnectionPayload(result.originalValue);
        if (parsed === null) {
          this.busy = false;
          this.busyLabel = '';
          this.errorText = '无法识别这个二维码。请扫描 Hearth 连接二维码，或直接输入站点地址。';
          return;
        }
        this.serverInput = parsed.serverUrl;
        this.validateServer(parsed.inviteCode);
      }).catch((error: BusinessError) => {
        this.busy = false;
        this.busyLabel = '';
        if (error.code !== USER_CANCELLED_SCAN) {
          this.errorText = '扫码没有完成，请重试或手动输入服务器地址。';
          console.error(`Hearth: scan failed: code=${error.code}, message=${error.message}`);
        }
      });
    } catch (error) {
      this.busy = false;
      this.busyLabel = '';
      this.errorText = '当前设备暂时无法使用扫码，请手动输入服务器地址。';
      console.error(`Hearth: scan capability unavailable: ${JSON.stringify(error)}`);
    }
  }

  private validateServer(inviteCode: string): void {
    this.errorText = '';
    this.clearProbe();
    this.inviteCode = sanitizeInviteCode(inviteCode);

    const parsed: ParsedConnection | null = parseConnectionPayload(this.serverInput);
    const serverUrl = parsed !== null ? parsed.serverUrl : normalizeServerUrl(this.serverInput);
    if (serverUrl.length === 0) {
      this.errorText = '请输入完整的站点地址，例如 https://hearth.example.com。';
      return;
    }
    const invite = parsed !== null && parsed.inviteCode.length > 0 ? parsed.inviteCode : this.inviteCode;
    this.enterServer(serverUrl, invite);
  }

  private enterServer(serverUrl: string, inviteCode: string): void {
    if (this.busy) {
      return;
    }
    this.busy = true;
    this.busyLabel = '正在打开界面…';
    this.errorText = '';
    const context = this.getAbilityContext();
    SettingsStore.saveServerUrl(context, serverUrl).then(() => {
      AppState.clearPendingNavigation();
      AppState.setPendingInvite(sanitizeInviteCode(inviteCode));
      return this.getUIContext().getRouter().replaceUrl({ url: 'pages/BrowserPage' });
    }).catch((error: BusinessError) => {
      this.errorText = '保存连接信息失败，请重试。';
      console.error(`Hearth: save server or navigate failed: ${JSON.stringify(error)}`);
    }).finally(() => {
      this.busy = false;
      this.busyLabel = '';
    });
  }

  private applyProbe(probe: InstanceProbe, inviteCode: string): void {
    const info: InstanceInfo = probe.instance;
    this.clearProbe();

    this.serverInput = probe.serverUrl;
    this.probedUrl = probe.serverUrl;
    this.siteName = (info.name ?? '').trim();
    this.siteDescription = (info.description ?? '').trim();
    const version = (info.version ?? '').trim();
    this.siteVersion = version.length > 0 ? `站点 v${version.replace(/^v/i, '')}` : '';
    this.announcement = (info.announcement ?? '').trim();
    this.plainHttp = probe.serverUrl.startsWith('http://');
    this.inviteDetected = inviteCode.length > 0;

    const minimum = (info.minClientVersion ?? info.min_client_version ?? '').trim();
    this.minVersionNote = minimum.length > 0 ? `站点要求的最低客户端版本：${minimum}（当前 ${APP_VERSION}）` : '';

    const registration = (info.registration ?? info.registration_mode ?? '').trim().toLowerCase();
    this.registrationCode = registration;
    if (registration === 'open') {
      this.registrationLabel = '开放注册';
      this.registrationDetail = '任何人都可以在这个站点创建账号。';
    } else if (registration === 'invite') {
      this.registrationLabel = '仅邀请注册';
      this.registrationDetail = '需要有效的站点邀请码才能创建账号。';
    } else if (registration === 'approval') {
      this.registrationLabel = '注册需审核';
      this.registrationDetail = '提交注册申请后，由站点管理员审核。';
    } else if (registration === 'closed') {
      this.registrationLabel = '暂不开放注册';
      this.registrationDetail = '站点目前仅允许已有账号登录。';
    } else {
      this.registrationLabel = '注册方式未知';
      this.registrationDetail = '站点没有返回可识别的注册方式，可进入后查看登录页。';
    }
  }

  private siteInitial(): string {
    const name = this.siteName.trim();
    return name.length > 0 ? name.slice(0, 1).toUpperCase() : 'H';
  }

  private enterSite(): void {
    if (this.busy || this.probedUrl.length === 0) {
      return;
    }
    this.errorText = '';
    this.busy = true;
    this.busyLabel = '正在进入站点…';
    const context = this.getAbilityContext();
    SettingsStore.saveServerUrl(context, this.probedUrl).then(() => {
      AppState.clearPendingNavigation();
      AppState.setPendingInvite(this.inviteCode);
      return this.getUIContext().getRouter().replaceUrl({ url: 'pages/BrowserPage' });
    }).catch((error: BusinessError) => {
      this.errorText = '保存连接信息失败，请重试。';
      console.error(`Hearth: save server or navigate failed: ${JSON.stringify(error)}`);
    }).finally(() => {
      this.busy = false;
      this.busyLabel = '';
    });
  }

  @Builder
  private brandHeader() {
    Image($r('app.media.hearth_icon'))
      .width(68)
      .height(68)
      .borderRadius(20)
      .objectFit(ImageFit.Cover)
    Text('Hearth')
      .fontSize(34)
      .fontWeight(FontWeight.Bold)
      .fontColor('#241C1A')
      .margin({ top: 14 })
    Text('把熟悉的社区，带回自己的服务器')
      .fontSize(15)
      .fontColor('#756A66')
      .margin({ top: 7 })
    Text('连接你的 Hearth')
      .fontSize(24)
      .fontWeight(FontWeight.Bold)
      .fontColor('#241C1A')
      .margin({ top: 26 })
  }

  @Builder
  private instancePreview() {
    Column() {
      Row({ space: 12 }) {
        Stack() {
          Text(this.siteInitial())
            .fontSize(22)
            .fontWeight(FontWeight.Bold)
            .fontColor('#FFFFFF')
        }
        .width(50)
        .height(50)
        .backgroundColor('#E8453C')
        .borderRadius(16)

        Column({ space: 6 }) {
          Text(this.siteName)
            .fontSize(21)
            .fontWeight(FontWeight.Bold)
            .fontColor('#241C1A')
            .maxLines(2)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .width('100%')

          Row({ space: 8 }) {
            Text(this.registrationLabel)
              .fontSize(13)
              .fontColor('#C93D34')
              .backgroundColor('#FCE9E5')
              .padding({ left: 10, right: 10, top: 4, bottom: 4 })
              .borderRadius(9)
            if (this.siteVersion.length > 0) {
              Text(this.siteVersion)
                .fontSize(13)
                .fontColor('#8A7C77')
            }
          }
          .alignItems(VerticalAlign.Center)
        }
        .layoutWeight(1)
        .alignItems(HorizontalAlign.Start)
      }
      .width('100%')
      .alignItems(VerticalAlign.Center)

      if (this.siteDescription.length > 0) {
        Text(this.siteDescription)
          .fontSize(14)
          .fontColor('#5C514D')
          .lineHeight(21)
          .width('100%')
          .margin({ top: 12 })
          .maxLines(3)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }

      Text(this.registrationDetail)
        .fontSize(13)
        .fontColor('#756A66')
        .lineHeight(20)
        .width('100%')
        .margin({ top: 10 })

      if (this.inviteDetected) {
        Row() {
          Text('邀请码已识别 · 进入站点后会自动预填')
            .fontSize(13)
            .fontColor('#9A4B20')
            .layoutWeight(1)
        }
        .width('100%')
        .backgroundColor('#FFF0E7')
        .borderRadius(11)
        .padding({ left: 12, right: 12, top: 9, bottom: 9 })
        .margin({ top: 12 })
      }

      if (this.plainHttp) {
        Text('这个地址使用明文 HTTP，仅建议在本机或可信局域网测试时使用。')
          .fontSize(12)
          .fontColor('#9A4B20')
          .lineHeight(18)
          .width('100%')
          .margin({ top: 10 })
      }

      if (this.minVersionNote.length > 0) {
        Text(this.minVersionNote)
          .fontSize(12)
          .fontColor('#756A66')
          .lineHeight(18)
          .width('100%')
          .margin({ top: 8 })
      }

      if (this.announcement.length > 0) {
        Column() {
          Text('站点公告')
            .fontSize(12)
            .fontWeight(FontWeight.Medium)
            .fontColor('#756A66')
            .width('100%')
          Text(this.announcement)
            .fontSize(13)
            .fontColor('#5C514D')
            .lineHeight(20)
            .margin({ top: 5 })
            .maxLines(4)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .width('100%')
        }
        .width('100%')
        .backgroundColor('#FFFFFF')
        .borderRadius(12)
        .padding({ left: 12, right: 12, top: 10, bottom: 10 })
        .margin({ top: 12 })
        .alignItems(HorizontalAlign.Start)
      }

      Row() {
        Text('连接信息只保存在这台设备上')
          .fontSize(12)
          .fontColor('#9B8F8A')
          .layoutWeight(1)
        Text('重新连接')
          .fontSize(13)
          .fontColor('#E8453C')
          .padding({ left: 10, right: 10, top: 6, bottom: 6 })
          .backgroundColor('#FFF1EC')
          .borderRadius(9)
          .onClick(() => {
            if (!this.busy) {
              this.validateServer(this.inviteCode);
            }
          })
      }
      .width('100%')
      .alignItems(VerticalAlign.Center)
      .margin({ top: 14 })
    }
    .width('100%')
    .backgroundColor('#FFF8F4')
    .borderRadius(18)
    .border({ width: 1, color: '#F2E4DD' })
    .padding({ left: 16, right: 16, top: 16, bottom: 12 })
    .margin({ top: 18 })
    .alignItems(HorizontalAlign.Start)
  }

  build() {
    Stack() {
      Column()
        .width('100%')
        .height('100%')
        .linearGradient({
          angle: 160,
          colors: [
            ['#FFF6EF', 0.0],
            ['#FFFBF8', 0.52],
            ['#FFE9E1', 1.0]
          ]
        })
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])

      Scroll() {
        Column() {
          Column() {
            this.brandHeader()

            Column() {
              Text('站点地址')
                .fontSize(13)
                .fontWeight(FontWeight.Medium)
                .fontColor('#756A66')
                .width('100%')

              Row({ space: 10 }) {
                TextInput({ text: this.serverInput, placeholder: 'https://hearth.example.com' })
                  .type(InputType.Normal)
                  .enterKeyType(EnterKeyType.Go)
                  .layoutWeight(1)
                  .height(52)
                  .fontSize(15)
                  .fontColor('#241C1A')
                  .placeholderColor('#A3958F')
                  .placeholderFont({ size: 14 })
                  .caretColor('#E8453C')
                  .backgroundColor('#F8F4F1')
                  .borderRadius(15)
                  .padding({ left: 14, right: 14 })
                  .maxLength(512)
                  .enabled(!this.busy)
                  .onChange((value: string) => {
                    this.onServerInputChanged(value);
                  })
                  .onSubmit(() => {
                    this.handlePrimaryAction();
                  })
              }
              .width('100%')
              .alignItems(VerticalAlign.Center)
              .margin({ top: 9 })

              Text('支持 http(s) 站点地址或 hearth://connect 连接内容')
                .fontSize(12)
                .fontColor('#A0918C')
                .width('100%')
                .margin({ top: 7 })

              Button('扫码连接')
                .type(ButtonType.Normal)
                .height(46)
                .width('100%')
                .fontSize(15)
                .fontWeight(FontWeight.Medium)
                .fontColor('#C93D34')
                .backgroundColor('#FFF0EB')
                .borderRadius(14)
                .margin({ top: 10 })
                .enabled(!this.busy)
                .onClick(() => {
                  this.scanServerQr();
                })

              Button({ type: ButtonType.Normal, stateEffect: true }) {
                Row() {
                  if (this.busy) {
                    LoadingProgress()
                      .width(20)
                      .height(20)
                      .color('#FFFFFF')
                      .margin({ right: 8 })
                  }
                  Text(this.primaryButtonLabel())
                    .fontSize(17)
                    .fontWeight(FontWeight.Medium)
                    .fontColor('#FFFFFF')
                    .maxLines(1)
                    .textOverflow({ overflow: TextOverflow.Ellipsis })
                }
                .justifyContent(FlexAlign.Center)
                .alignItems(VerticalAlign.Center)
              }
              .width('100%')
              .height(54)
              .borderRadius(17)
              .margin({ top: 14 })
              .linearGradient({
                angle: 135,
                colors: [
                  ['#E8453C', 0.0],
                  ['#FF7A4D', 1.0]
                ]
              })
              .enabled(!this.busy)
              .opacity(this.busy ? 0.82 : 1)
              .shadow({ radius: 18, color: '#33E8453C', offsetX: 0, offsetY: 8 })
              .onClick(() => {
                this.handlePrimaryAction();
              })

              if (this.errorText.length > 0) {
                Text(this.errorText)
                  .fontSize(14)
                  .fontColor('#B8322B')
                  .backgroundColor('#FFF1EE')
                  .borderRadius(12)
                  .padding({ left: 12, right: 12, top: 10, bottom: 10 })
                  .lineHeight(20)
                  .width('100%')
                  .margin({ top: 12 })
              }

              if (this.probedUrl.length > 0) {
                this.instancePreview()
              }
            }
            .width('100%')
            .backgroundColor('#FFFFFF')
            .borderRadius(26)
            .padding(20)
            .margin({ top: 22 })
            .shadow({ radius: 30, color: '#14000000', offsetX: 0, offsetY: 12 })
            .alignItems(HorizontalAlign.Start)

            Text('输入或扫描站点地址即可连接。\n连接信息只保存在这台设备上。')
              .fontSize(12)
              .fontColor('#9B8F8A')
              .lineHeight(18)
              .textAlign(TextAlign.Center)
              .margin({ top: 18, bottom: 4 })
          }
          .width('100%')
          .constraintSize({ maxWidth: 540 })
          .padding({ left: 22, right: 22, top: 42, bottom: 28 })
        }
        .width('100%')
        .alignItems(HorizontalAlign.Center)
      }
      .width('100%')
      .height('100%')
      .scrollBar(BarState.Off)
      .edgeEffect(EdgeEffect.Spring)
    }
    .width('100%')
    .height('100%')
  }
}
