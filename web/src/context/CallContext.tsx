import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { CallMedia, CallSession, RtcIceServer, User, WsMessage } from '../types';
import {
  acquireLocalMedia,
  describeMediaError,
  fetchRtcConfig,
  isMediaSupported,
  newCallId,
  type CallSignal,
} from '../lib/rtc';
import { toast } from '../lib/toast';
import { CallOverlay } from '../components/CallOverlay';
import { useSocket } from './SocketContext';

type SdpSignal = Extract<CallSignal, { type: 'offer' | 'answer' }>;

interface StartCallInput {
  conversationId: number;
  peer: User;
  media: CallMedia;
}

interface CallContextValue {
  session: CallSession | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  muted: boolean;
  cameraOff: boolean;
  mediaSupported: boolean;
  startCall: (input: StartCallInput) => Promise<void>;
  acceptCall: () => Promise<void>;
  rejectCall: () => void;
  hangup: () => void;
  toggleMute: () => void;
  toggleCamera: () => void;
}

const CallContext = createContext<CallContextValue | null>(null);

function callEndReasonText(reason: unknown) {
  switch (reason) {
    case 'busy':
      return '对方正在通话中。';
    case 'timeout':
      return '对方未接听，通话已结束。';
    case 'disconnect':
      return '通话连接已断开。';
    case 'hangup':
      return '通话已结束。';
    case 'rejected':
      return '对方拒绝了通话。';
    default:
      return '通话已结束。';
  }
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { status, send, subscribe } = useSocket();
  const [session, setSession] = useState<CallSession | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);

  // 仅通话期间允许媒体自动播放，避免聊天里的视频附件绕过手势限制。
  useEffect(() => {
    const bridge = window.hearthShell || window.HearthShell;
    bridge?.setMediaAutoplay?.(Boolean(session));
    return () => bridge?.setMediaAutoplay?.(false);
  }, [session]);

  const sessionRef = useRef<CallSession | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const signalQueueRef = useRef<SdpSignal[]>([]);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const processingCallRef = useRef<string | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;

  const setCurrent = useCallback((next: CallSession | null) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  const patchSession = useCallback((patch: Partial<CallSession>) => {
    const current = sessionRef.current;
    if (!current) return;
    const next = { ...current, ...patch };
    sessionRef.current = next;
    setSession(next);
  }, []);

  /** 读取最新的 session，避免 TypeScript 对整个回调内的 ref 做过窄收窄。 */
  const isCurrentCall = useCallback((callId: string): boolean => sessionRef.current?.callId === callId, []);

  const cleanup = useCallback(() => {
    const stream = localStreamRef.current;
    if (stream) stream.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    setLocalStream(null);

    const remote = remoteStreamRef.current;
    if (remote) remote.getTracks().forEach((track) => track.stop());
    remoteStreamRef.current = null;
    setRemoteStream(null);

    const pc = pcRef.current;
    pcRef.current = null;
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        /* noop */
      }
    }

    signalQueueRef.current = [];
    pendingCandidatesRef.current = [];
    setCurrent(null);
    setMuted(false);
    setCameraOff(false);
  }, [setCurrent]);

  const flushPendingCandidates = useCallback(async (pc: RTCPeerConnection) => {
    const candidates = pendingCandidatesRef.current;
    pendingCandidatesRef.current = [];
    for (const candidate of candidates) {
      try {
        await pc.addIceCandidate(candidate);
      } catch (error) {
        console.warn('[Hearth RTC] 添加 ICE candidate 失败', error);
      }
    }
  }, []);

  const createPeerConnection = useCallback(
    (current: CallSession, stream: MediaStream, iceServers: RtcIceServer[]) => {
      if (!isCurrentCall(current.callId)) return null;
      let pc: RTCPeerConnection;
      try {
        pc = new RTCPeerConnection({ iceServers });
      } catch (error) {
        console.error('[Hearth RTC] 创建 RTCPeerConnection 失败', error);
        return null;
      }

      for (const track of stream.getTracks()) pc.addTrack(track, stream);

      const remote = new MediaStream();
      remoteStreamRef.current = remote;
      setRemoteStream(remote);

      pc.ontrack = (event) => {
        if (!isCurrentCall(current.callId)) return;
        remote.addTrack(event.track);
        const next = new MediaStream(remote.getTracks());
        remoteStreamRef.current = next;
        setRemoteStream(next);
      };

      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        const active = sessionRef.current;
        if (!active || active.callId !== current.callId) return;
        send({
          type: 'call.signal',
          data: {
            callId: active.callId,
            signal: { type: 'candidate', candidate: event.candidate.toJSON() },
          },
        });
      };

      pc.onconnectionstatechange = () => {
        const active = sessionRef.current;
        if (!active || active.callId !== current.callId || pcRef.current !== pc) return;
        if (pc.connectionState === 'connected') {
          patchSession({ phase: 'active', connectedAt: Date.now() });
        } else if (pc.connectionState === 'failed') {
          send({ type: 'call.end', data: { callId: active.callId } });
          cleanup();
          toast('无法建立通话连接，请检查网络或 TURN 配置后重试。', 'error');
        }
      };

      pcRef.current = pc;
      return pc;
    },
    [cleanup, isCurrentCall, patchSession, send],
  );

  const processSignal = useCallback(
    async (current: CallSession, signal: SdpSignal) => {
      const pc = pcRef.current;
      if (!pc || !isCurrentCall(current.callId)) return;
      try {
        if (signal.type === 'offer') {
          if (current.direction !== 'incoming') return;
          if (pc.signalingState !== 'stable') return;
          await pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
          await flushPendingCandidates(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (!isCurrentCall(current.callId)) return;
          const sdp = pc.localDescription?.sdp || answer.sdp;
          if (sdp) {
            send({
              type: 'call.signal',
              data: { callId: current.callId, signal: { type: 'answer', sdp } },
            });
          }
          patchSession({ phase: 'connecting' });
        } else if (signal.type === 'answer') {
          if (current.direction !== 'outgoing') return;
          if (pc.signalingState !== 'have-local-offer') return;
          await pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
          await flushPendingCandidates(pc);
          patchSession({ phase: 'connecting' });
        }
      } catch (error) {
        console.error('[Hearth RTC] 信令处理失败', error);
        if (isCurrentCall(current.callId)) {
          send({ type: 'call.end', data: { callId: current.callId } });
          cleanup();
          toast('通话连接建立失败，请检查网络后重试。', 'error');
        }
      }
    },
    [cleanup, flushPendingCandidates, patchSession, send],
  );

  const flushSignals = useCallback(
    async function flush(current: CallSession) {
      if (processingCallRef.current !== null) return;
      const pc = pcRef.current;
      if (!pc) return;
      processingCallRef.current = current.callId;
      try {
        while (
          signalQueueRef.current.length > 0 &&
          isCurrentCall(current.callId) &&
          pcRef.current === pc
        ) {
          const signal = signalQueueRef.current.shift();
          if (!signal) continue;
          await processSignal(current, signal);
        }
      } finally {
        processingCallRef.current = null;
        const active = sessionRef.current;
        // 清理旧通话后若立即开始新通话，旧 flush 的 finally 需要接手新会话队列。
        if (active && signalQueueRef.current.length > 0 && pcRef.current) {
          void flush(active);
        }
      }
    },
    [processSignal],
  );

  const enqueueSignal = useCallback(
    (current: CallSession, signal: CallSignal) => {
      if (signal.type === 'candidate') {
        if (!signal.candidate) return;
        const pc = pcRef.current;
        if (!pc || !pc.remoteDescription) {
          pendingCandidatesRef.current.push(signal.candidate);
          return;
        }
        void pc.addIceCandidate(signal.candidate).catch((error) => {
          console.warn('[Hearth RTC] 添加 ICE candidate 失败', error);
        });
        return;
      }
      signalQueueRef.current.push(signal);
      void flushSignals(current);
    },
    [flushSignals],
  );

  const sendOffer = useCallback(
    async (current: CallSession) => {
      const pc = pcRef.current;
      if (!pc || !isCurrentCall(current.callId)) return;
      try {
        if (pc.signalingState !== 'stable') return;
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        if (!isCurrentCall(current.callId)) return;
        const sdp = pc.localDescription?.sdp || offer.sdp;
        if (sdp) {
          send({
            type: 'call.signal',
            data: { callId: current.callId, signal: { type: 'offer', sdp } },
          });
        }
        patchSession({ phase: 'connecting' });
      } catch (error) {
        console.error('[Hearth RTC] 创建 offer 失败', error);
        if (isCurrentCall(current.callId)) {
          send({ type: 'call.end', data: { callId: current.callId } });
          cleanup();
          toast('发起通话失败，请重试。', 'error');
        }
      }
    },
    [cleanup, isCurrentCall, patchSession, send],
  );

  const startCall = useCallback(
    async ({ conversationId, peer, media }: StartCallInput) => {
      if (sessionRef.current) {
        toast('当前已有通话或来电，请先处理。', 'info');
        return;
      }
      if (statusRef.current !== 'open') {
        toast('实时连接尚未就绪，请稍后重试。', 'error');
        return;
      }
      if (!isMediaSupported()) {
        toast(
          '当前环境不支持音视频通话（缺少 getUserMedia）。请使用支持 WebRTC 的现代浏览器并通过 HTTPS 访问。',
          'error',
        );
        return;
      }

      const callId = newCallId();
      const initial: CallSession = {
        callId,
        conversationId,
        peer,
        media,
        direction: 'outgoing',
        phase: 'preparing',
      };
      setCurrent(initial);

      let config;
      try {
        config = await fetchRtcConfig();
      } catch (error) {
        if (isCurrentCall(callId)) {
          cleanup();
          const detail = error instanceof Error && error.message ? `：${error.message}` : '';
          toast(`获取通话网络配置失败${detail}`, 'error');
        }
        return;
      }
      if (!isCurrentCall(callId)) return;

      let stream: MediaStream;
      try {
        stream = await acquireLocalMedia(media);
      } catch (error) {
        if (isCurrentCall(callId)) {
          cleanup();
          toast(describeMediaError(error), 'error');
        }
        return;
      }
      if (!isCurrentCall(callId)) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      localStreamRef.current = stream;
      setLocalStream(stream);
      const iceServers = Array.isArray(config.iceServers) ? config.iceServers : [];
      const pc = createPeerConnection(initial, stream, iceServers);
      if (!pc) {
        if (isCurrentCall(callId)) {
          cleanup();
          toast('无法初始化通话连接。', 'error');
        }
        return;
      }

      const sent = send({
        type: 'call.invite',
        data: { callId, toUserId: peer.id, conversationId, media },
      });
      if (!sent) {
        if (isCurrentCall(callId)) {
          cleanup();
          toast('实时连接已断开，请稍后重试。', 'error');
        }
        return;
      }
      if (isCurrentCall(callId)) patchSession({ phase: 'calling' });
    },
    [cleanup, createPeerConnection, isCurrentCall, patchSession, send, setCurrent],
  );

  const acceptCall = useCallback(async () => {
    const current = sessionRef.current;
    if (!current || current.direction !== 'incoming' || current.phase !== 'incoming') return;
    if (!isMediaSupported()) {
      toast(
        '当前环境不支持音视频通话（缺少 getUserMedia）。请使用支持 WebRTC 的现代浏览器并通过 HTTPS 访问。',
        'error',
      );
      return;
    }

    const callId = current.callId;
    patchSession({ phase: 'preparing' });

    let config;
    try {
      config = await fetchRtcConfig();
    } catch (error) {
      if (isCurrentCall(callId)) {
        send({ type: 'call.reject', data: { callId } });
        cleanup();
        const detail = error instanceof Error && error.message ? `：${error.message}` : '';
        toast(`获取通话网络配置失败${detail}`, 'error');
      }
      return;
    }
    if (!isCurrentCall(callId)) return;

    let stream: MediaStream;
    try {
      stream = await acquireLocalMedia(current.media);
    } catch (error) {
      if (isCurrentCall(callId)) {
        send({ type: 'call.reject', data: { callId } });
        cleanup();
        toast(describeMediaError(error), 'error');
      }
      return;
    }
    if (!isCurrentCall(callId)) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    localStreamRef.current = stream;
    setLocalStream(stream);
    const iceServers = Array.isArray(config.iceServers) ? config.iceServers : [];
    const pc = createPeerConnection(current, stream, iceServers);
    if (!pc) {
      if (isCurrentCall(callId)) {
        send({ type: 'call.reject', data: { callId } });
        cleanup();
        toast('无法初始化通话连接。', 'error');
      }
      return;
    }

    const sent = send({ type: 'call.accept', data: { callId } });
    if (!sent) {
      if (isCurrentCall(callId)) {
        cleanup();
        toast('实时连接已断开，请稍后重试。', 'error');
      }
      return;
    }
    patchSession({ phase: 'connecting' });
    void flushSignals(current);
  }, [cleanup, createPeerConnection, flushSignals, patchSession, send]);

  const rejectCall = useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;
    if (current.direction !== 'incoming') return;
    send({ type: 'call.reject', data: { callId: current.callId } });
    cleanup();
  }, [cleanup, send]);

  const hangup = useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;
    if (current.phase === 'incoming' || (current.direction === 'incoming' && current.phase === 'preparing')) {
      send({ type: 'call.reject', data: { callId: current.callId } });
    } else if (current.phase !== 'preparing') {
      send({ type: 'call.end', data: { callId: current.callId } });
    }
    cleanup();
  }, [cleanup, send]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const tracks = stream.getAudioTracks();
    if (tracks.length === 0) return;
    const nextMuted = tracks.some((track) => track.enabled);
    tracks.forEach((track) => {
      track.enabled = !nextMuted;
    });
    setMuted(nextMuted);
  }, []);

  const toggleCamera = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const tracks = stream.getVideoTracks();
    if (tracks.length === 0) return;
    const nextOff = tracks.some((track) => track.enabled);
    tracks.forEach((track) => {
      track.enabled = !nextOff;
    });
    setCameraOff(nextOff);
  }, []);

  const handleCallEvent = useCallback(
    (message: WsMessage) => {
      if (!message.type?.startsWith('call.')) return;
      const data = (message.data && typeof message.data === 'object'
        ? message.data
        : {}) as Record<string, unknown>;
      const callId = typeof data.callId === 'string' ? data.callId : '';
      if (!callId) return;
      const current = sessionRef.current;

      switch (message.type) {
        case 'call.incoming': {
          if (current) {
            if (current.callId !== callId) {
              send({ type: 'call.reject', data: { callId, reason: 'busy' } });
            }
            return;
          }
          const fromUser = data.fromUser as User | undefined;
          const conversationId = typeof data.conversationId === 'number' ? data.conversationId : 0;
          if (!fromUser || typeof fromUser.id !== 'number' || !conversationId) return;
          setCurrent({
            callId,
            conversationId,
            peer: fromUser,
            media: data.media === 'video' ? 'video' : 'audio',
            direction: 'incoming',
            phase: 'incoming',
          });
          break;
        }
        case 'call.accepted': {
          if (!current || current.callId !== callId || current.direction !== 'outgoing') return;
          if (current.phase !== 'calling' && current.phase !== 'preparing') return;
          patchSession({ phase: 'connecting' });
          void sendOffer(current);
          break;
        }
        case 'call.rejected': {
          if (!current || current.callId !== callId) return;
          cleanup();
          if (data.reason === 'busy') toast('对方正在通话中。', 'info');
          else if (data.reason === 'error') toast('通话请求无效，已结束。', 'error');
          else toast('对方拒绝了通话。', 'info');
          break;
        }
        case 'call.ended': {
          if (!current || current.callId !== callId) return;
          cleanup();
          const reason = data.reason;
          if (reason === 'busy') toast('当前已有其他通话，无法发起。', 'error');
          else toast(callEndReasonText(reason), 'info');
          break;
        }
        case 'call.signal': {
          if (!current || current.callId !== callId) return;
          if (typeof data.fromUserId === 'number' && data.fromUserId !== current.peer.id) return;
          const signal = data.signal as CallSignal | undefined;
          if (!signal || typeof signal !== 'object') return;
          if (signal.type === 'offer' || signal.type === 'answer') {
            if (typeof signal.sdp !== 'string' || !signal.sdp) return;
            enqueueSignal(current, signal);
          } else if (signal.type === 'candidate') {
            enqueueSignal(current, signal);
          }
          break;
        }
        default:
          break;
      }
    },
    [cleanup, enqueueSignal, patchSession, send, sendOffer, setCurrent],
  );

  const eventHandlerRef = useRef<(message: WsMessage) => void>(() => undefined);
  useEffect(() => {
    eventHandlerRef.current = handleCallEvent;
  }, [handleCallEvent]);

  useEffect(() => {
    return subscribe((message) => eventHandlerRef.current(message));
  }, [subscribe]);

  useEffect(() => {
    if (status === 'closed' && sessionRef.current) {
      cleanup();
      toast('实时连接已断开，通话已结束。', 'error');
    }
  }, [cleanup, status]);

  useEffect(() => {
    return () => {
      cleanup();
    };
  }, [cleanup]);

  const mediaSupported = isMediaSupported();
  const value = useMemo<CallContextValue>(
    () => ({
      session,
      localStream,
      remoteStream,
      muted,
      cameraOff,
      mediaSupported,
      startCall,
      acceptCall,
      rejectCall,
      hangup,
      toggleMute,
      toggleCamera,
    }),
    [
      acceptCall,
      cameraOff,
      hangup,
      localStream,
      mediaSupported,
      muted,
      rejectCall,
      remoteStream,
      session,
      startCall,
      toggleCamera,
      toggleMute,
    ],
  );

  return (
    <CallContext.Provider value={value}>
      {children}
      <CallOverlay
        session={session}
        localStream={localStream}
        remoteStream={remoteStream}
        muted={muted}
        cameraOff={cameraOff}
        mediaSupported={mediaSupported}
        onAccept={acceptCall}
        onReject={rejectCall}
        onHangup={hangup}
        onToggleMute={toggleMute}
        onToggleCamera={toggleCamera}
      />
    </CallContext.Provider>
  );
}

export function useCall() {
  const context = useContext(CallContext);
  if (!context) throw new Error('useCall 必须在 CallProvider 内使用');
  return context;
}
