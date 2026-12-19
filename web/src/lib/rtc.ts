import type { CallMedia, RtcConfig } from '../types';
import { api } from './api';

export type CallSignal =
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | { type: 'candidate'; candidate: RTCIceCandidateInit | null };

export function isMediaSupported() {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof RTCPeerConnection !== 'undefined'
  );
}

export function assertMediaSupported() {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('当前环境不支持音视频通话（缺少 getUserMedia）。请使用支持 WebRTC 的现代浏览器，或通过 HTTPS 访问。');
  }
  if (typeof RTCPeerConnection === 'undefined') {
    throw new Error('当前浏览器不支持 WebRTC 通话（缺少 RTCPeerConnection）。');
  }
}

export async function fetchRtcConfig() {
  return api.get<RtcConfig>('/rtc/config', { silent: true });
}

export async function acquireLocalMedia(media: CallMedia) {
  assertMediaSupported();
  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video:
      media === 'video'
        ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }
        : false,
  });
}

export function describeMediaError(error: unknown) {
  const name =
    error && typeof error === 'object' && 'name' in error ? String((error as { name?: string }).name) : '';
  if (['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(name)) {
    return '麦克风/摄像头权限被拒绝，请在浏览器或系统设置中允许后重试。';
  }
  if (['NotFoundError', 'DevicesNotFoundError'].includes(name)) {
    return '未找到可用的麦克风或摄像头，请检查设备连接。';
  }
  if (['NotReadableError', 'TrackStartError', 'AbortError'].includes(name)) {
    return '麦克风或摄像头正被其他应用占用，请关闭相关程序后重试。';
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return '当前设备不满足所需的音视频参数。';
  }
  if (name === 'TypeError') {
    return '当前浏览器不支持所需的音视频能力。';
  }
  if (error instanceof Error && error.message) return error.message;
  return '无法启动音视频设备，请检查权限和系统设置。';
}

export function newCallId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const random = () => Math.random().toString(36).slice(2, 10);
  return `call-${Date.now().toString(36)}-${random()}-${random()}`;
}
