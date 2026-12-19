import { useEffect, useRef, useState } from 'react';
import type { CallSession } from '../types';
import { cx, formatDuration } from '../lib/format';
import { Avatar } from './Avatar';
import { Icon } from './Icon';

interface CallOverlayProps {
  session: CallSession | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  muted: boolean;
  cameraOff: boolean;
  mediaSupported: boolean;
  onAccept: () => Promise<void>;
  onReject: () => void;
  onHangup: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
}

function phaseText(session: CallSession) {
  switch (session.phase) {
    case 'preparing':
      return '正在准备设备…';
    case 'calling':
      return '正在呼叫…';
    case 'connecting':
      return '正在连接…';
    case 'incoming':
      return session.media === 'video' ? '邀请你进行视频通话' : '邀请你进行语音通话';
    default:
      return '通话中';
  }
}

export function CallOverlay({
  session,
  localStream,
  remoteStream,
  muted,
  cameraOff,
  mediaSupported,
  onAccept,
  onReject,
  onHangup,
  onToggleMute,
  onToggleCamera,
}: CallOverlayProps) {
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const isActive = session?.phase === 'active';

  useEffect(() => {
    if (!isActive) {
      setNow(Date.now());
      return;
    }
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isActive, session?.callId]);

  useEffect(() => {
    if (!session) return;
    const element = session.media === 'video' ? remoteVideoRef.current : remoteAudioRef.current;
    if (!element) return;
    if (element.srcObject !== remoteStream) element.srcObject = remoteStream;
    if (remoteStream) void element.play().catch(() => undefined);
  }, [remoteStream, session?.media, session?.phase]);

  useEffect(() => {
    if (!session) return;
    const element = localVideoRef.current;
    if (!element) return;
    if (element.srcObject !== localStream) element.srcObject = localStream;
    if (localStream) void element.play().catch(() => undefined);
  }, [localStream, session?.media, session?.phase]);

  if (!session) return null;

  const elapsed =
    session.phase === 'active' && session.connectedAt
      ? Math.max(0, Math.floor((now - session.connectedAt) / 1000))
      : 0;
  const statusText = session.phase === 'active' ? formatDuration(elapsed) : phaseText(session);

  if (session.phase === 'incoming') {
    return (
      <div className="call-overlay call-overlay-incoming" role="dialog" aria-modal="true" aria-label="来电">
        <div className="call-incoming-card">
          <div className="call-incoming-avatar">
            <Avatar name={session.peer.displayName || session.peer.username} src={session.peer.avatar} size={96} />
            <span className="call-incoming-ring" aria-hidden="true" />
          </div>
          <p className="call-incoming-kicker">{session.media === 'video' ? '视频来电' : '语音来电'}</p>
          <h2>{session.peer.displayName || session.peer.username}</h2>
          <p className="call-incoming-username">@{session.peer.username}</p>
          {!mediaSupported && (
            <p className="call-unsupported">
              当前环境不支持音视频通话。请使用支持 WebRTC 的现代浏览器，并通过 HTTPS 访问。
            </p>
          )}
          <div className="call-incoming-actions">
            <div className="call-incoming-action">
              <button type="button" className="call-round call-reject" onClick={onReject} aria-label="拒绝来电">
                <Icon name="phone-off" size={26} />
              </button>
              <span>拒绝</span>
            </div>
            <div className="call-incoming-action">
              <button
                type="button"
                className="call-round call-accept"
                onClick={() => void onAccept()}
                aria-label="接听来电"
                disabled={!mediaSupported}
              >
                <Icon name={session.media === 'video' ? 'video' : 'phone'} size={26} />
              </button>
              <span>接听</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const controlsDisabled = !localStream || session.phase === 'preparing';

  return (
    <div className="call-overlay" role="dialog" aria-modal="true" aria-label="通话">
      {session.media === 'video' && (
        <video
          ref={remoteVideoRef}
          className={cx('call-remote-video', session.phase !== 'active' && 'is-connecting')}
          autoPlay
          playsInline
        />
      )}
      {session.media === 'audio' && <audio ref={remoteAudioRef} autoPlay playsInline className="visually-hidden" />}
      <div className="call-scrim" aria-hidden="true" />

      <div className="call-topbar">
        <div className="call-topbar-peer">
          <Avatar name={session.peer.displayName || session.peer.username} src={session.peer.avatar} size={38} />
          <div className="call-topbar-copy">
            <strong>{session.peer.displayName || session.peer.username}</strong>
            <span>{statusText}</span>
          </div>
        </div>
        <div className="call-topbar-meta">{session.media === 'video' ? '视频通话' : '语音通话'}</div>
      </div>

      {session.media === 'audio' ? (
        <div className="call-audio-stage">
          <div className="call-audio-avatar">
            <span className="call-audio-halo" aria-hidden="true" />
            <Avatar name={session.peer.displayName || session.peer.username} src={session.peer.avatar} size={124} />
          </div>
          <h2>{session.peer.displayName || session.peer.username}</h2>
          <p className="call-audio-status">{statusText}</p>
        </div>
      ) : (
        <div className="call-video-stage">
          {session.phase !== 'active' && (
            <div className="call-video-status">
              <span className="call-pulse" aria-hidden="true" />
              <p>{statusText}</p>
            </div>
          )}
        </div>
      )}

      {session.media === 'video' && localStream && (
        <div className={cx('call-local-preview', cameraOff && 'is-off')}>
          <video ref={localVideoRef} autoPlay playsInline muted />
          {cameraOff && <span>摄像头已关闭</span>}
        </div>
      )}

      <div className="call-controls" role="group" aria-label="通话控制">
        <button
          type="button"
          className={cx('call-ctl', muted && 'is-off')}
          onClick={onToggleMute}
          disabled={controlsDisabled}
          aria-label={muted ? '取消静音' : '静音'}
          aria-pressed={muted}
        >
          <Icon name={muted ? 'mic-off' : 'mic'} size={24} />
        </button>
        {session.media === 'video' && (
          <button
            type="button"
            className={cx('call-ctl', cameraOff && 'is-off')}
            onClick={onToggleCamera}
            disabled={controlsDisabled}
            aria-label={cameraOff ? '打开摄像头' : '关闭摄像头'}
            aria-pressed={cameraOff}
          >
            <Icon name={cameraOff ? 'video-off' : 'video'} size={24} />
          </button>
        )}
        <button
          type="button"
          className="call-ctl call-ctl-hangup"
          onClick={onHangup}
          aria-label={session.direction === 'incoming' && session.phase === 'preparing' ? '取消通话' : '挂断'}
        >
          <Icon name="phone-off" size={26} />
        </button>
      </div>
      <p className="call-hint">
        {session.phase === 'active'
          ? '通话内容仅在双方设备间传输'
          : session.phase === 'calling'
            ? '等待对方接听'
            : session.phase === 'preparing'
              ? '请允许浏览器访问麦克风和摄像头'
              : '正在建立点对点连接'}
      </p>
    </div>
  );
}
