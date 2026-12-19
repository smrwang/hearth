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
import type { WsMessage } from '../types';
import { HearthSocket, type SocketState, type WsListener } from '../lib/ws';
import { useAuth } from './AuthContext';

interface SocketContextValue {
  status: SocketState;
  send: (message: WsMessage) => boolean;
  subscribe: (listener: WsListener) => () => void;
}

const SocketContext = createContext<SocketContextValue | null>(null);

/**
 * 认证后的 WS 生命周期由 ProtectedRoute 内的 Provider 负责。
 * AppShell 与 CallProvider 共享同一条连接。
 */
export function SocketProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const socketRef = useRef<HearthSocket | null>(null);
  if (!socketRef.current) socketRef.current = new HearthSocket();
  const [status, setStatus] = useState<SocketState>('closed');

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !user) return;
    const off = socket.onStateChange(setStatus);
    setStatus(socket.getState());
    socket.connect();
    const nudge = () => socket.nudge();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') socket.nudge();
    };
    window.addEventListener('online', nudge);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', nudge);
      document.removeEventListener('visibilitychange', onVisibility);
      off();
      socket.disconnect();
    };
  }, [user]);

  const send = useCallback((message: WsMessage) => {
    return socketRef.current?.send(message) ?? false;
  }, []);

  const subscribe = useCallback((listener: WsListener) => {
    return socketRef.current?.subscribe(listener) ?? (() => undefined);
  }, []);

  const value = useMemo<SocketContextValue>(
    () => ({ status, send, subscribe }),
    [send, status, subscribe],
  );

  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export function useSocket() {
  const context = useContext(SocketContext);
  if (!context) throw new Error('useSocket 必须在 SocketProvider 内使用');
  return context;
}
