import { appUrl } from './api';

/** Public releases used for the always-available client downloads. */
export const CLIENT_RELEASE_URL = 'https://github.com/smrwang/hearth/releases/tag/clients-0.3.0';
const RELEASE_ASSET_BASE = 'https://github.com/smrwang/hearth/releases/download/clients-0.3.0';
const DESKTOP_ASSET_BASE = 'https://github.com/smrwang/hearth/releases/download/clients-0.3.0';

export interface ClientDownload {
  id: string;
  platform: string;
  version: string;
  note: string;
  href: string;
  action: string;
  secondaryHref?: string;
  secondaryAction?: string;
  download?: boolean;
}

export const CLIENT_DOWNLOADS: ClientDownload[] = [
  {
    id: 'android',
    platform: 'Android',
    version: '0.3.0',
    note: 'APK · 扫码或输入服务器地址连接任意自托管 Hearth',
    href: `${RELEASE_ASSET_BASE}/Hearth-Android-0.3.0.apk`,
    action: '下载 APK',
    download: true,
  },
  {
    id: 'harmony',
    platform: 'HarmonyOS NEXT',
    version: '0.3.0',
    note: 'HAP · 内置前端与 ArkWeb 连接，支持 API 12 及以上',
    href: `${RELEASE_ASSET_BASE}/Hearth-HarmonyOS-0.3.0.hap`,
    action: '下载 HAP',
    download: true,
  },
  {
    id: 'windows',
    platform: 'Windows',
    version: '0.3.0',
    note: 'x64 可执行文件 · Tauri 桌面客户端（免安装）',
    href: `${DESKTOP_ASSET_BASE}/Hearth-Windows-0.3.0-x64.exe`,
    action: '下载可执行文件',
    download: true,
  },
  {
    id: 'linux',
    platform: 'Linux',
    version: '0.3.0',
    note: 'amd64 .deb · 也提供可直接运行的 Tauri 二进制',
    href: `${DESKTOP_ASSET_BASE}/Hearth-Linux-0.3.0-amd64.deb`,
    action: '下载 .deb',
    secondaryHref: `${DESKTOP_ASSET_BASE}/Hearth-Linux-0.3.0-x86_64`,
    secondaryAction: '可执行文件',
    download: true,
  },
  {
    id: 'web',
    platform: 'Web',
    version: '在线',
    note: '打开即用；也可下载静态前端包，部署到自己的服务器',
    href: appUrl(''),
    action: '打开 Web 版',
    secondaryHref: `${RELEASE_ASSET_BASE}/Hearth-Web-0.3.0.zip`,
    secondaryAction: '静态前端包',
  },
];
