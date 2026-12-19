import type { WsMessage } from '../types';
import { apiUrl, getAccessToken, getRefreshToken, refreshAccessToken, type RefreshOutcome } from './api';

export type SocketState = 'connecting' | 'open' | 'closed';
export type WsListener = (message: WsMessage) => void;
export type SocketStateListener = (state: SocketState) => void;

/**
 * 单条经过认证的 WS 连接。断线后按 1s, 2s, 4s … 最大 30s 退避重连，
 * 并在每次重连前刷新 access token（契约第 13 节）。ping/pong 在内部消化。
 */
export class HearthSocket {
  private ws: WebSocket | null = null;
  private listeners = new Set<WsListener>();
  private stateListeners = new Set<SocketStateListener>();
  private state: SocketState = 'closed';
  private shouldRun = false;
  private opening = false;
  private attempt = 0;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private connectTimer: number | null = null;
  private lastSeenAt = 0;

  constructor(
    private readonly tokenProvider: () => string | null = getAccessToken,
    private readonly refresher: () => Promise<RefreshOutcome> = refreshAccessToken,
  ) {}

  connect() {
    if (this.shouldRun && (this.state === 'open' || this.state === 'connecting')) return;
    this.shouldRun = true;
    this.attempt = 0;
    void this.openSocket();
  }

  disconnect() {
    this.shouldRun = false;
    this.clearReconnect();
    this.clearConnectTimer();
    this.stopHeartbeat();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        /* noop */
      }
    }
    this.setState('closed');
  }

  send(message: WsMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  subscribe(listener: WsListener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onStateChange(listener: SocketStateListener) {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  getState() {
    return this.state;
  }

  private setState(next: SocketState) {
    if (this.state === next) return;
    this.state = next;
    for (const listener of this.stateListeners) listener(next);
  }

  private async openSocket() {
    if (!this.shouldRun || this.opening) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.opening = true;
    try {
      let token = this.tokenProvider();
      if (!token) {
        const refreshed = await this.refresher();
        token = this.tokenProvider();
        if (!this.shouldRun) return;
        if (refreshed !== 'ok' || !token) {
          this.setState('closed');
          if (getRefreshToken()) this.scheduleReconnect();
          return;
        }
      }
      if (!this.shouldRun) return;

      this.setState('connecting');
      const ws = new WebSocket(this.buildUrl());
      this.ws = ws;
      this.connectTimer = window.setTimeout(() => {
        if (this.ws === ws && ws.readyState !== WebSocket.OPEN) {
          try {
            ws.close();
          } catch {
            /* onclose will run */
          }
        }
      }, 10_000);

      ws.onopen = () => {
        if (this.ws !== ws) return;
        try {
          // 首帧鉴权：令牌不出现在 URL / 访问日志中。
          ws.send(JSON.stringify({ type: 'auth', data: { token } }));
        } catch {
          ws.close();
          return;
        }
        this.clearConnectTimer();
        this.attempt = 0;
        this.lastSeenAt = Date.now();
        this.setState('open');
        this.startHeartbeat();
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        this.lastSeenAt = Date.now();
        try {
          const message = JSON.parse(String(event.data)) as WsMessage;
          if (!message || message.type === 'pong') return;
          for (const listener of this.listeners) {
            try {
              listener(message);
            } catch (error) {
              console.error('[Hearth WS] 事件处理失败', error);
            }
          }
        } catch {
          /* 忽略格式错误的服务端消息 */
        }
      };

      ws.onerror = () => {
        /* onclose 会触发退避重连 */
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.clearConnectTimer();
        this.ws = null;
        this.stopHeartbeat();
        this.setState('closed');
        this.scheduleReconnect();
      };
    } catch {
      this.clearConnectTimer();
      this.setState('closed');
      this.scheduleReconnect();
    } finally {
      this.opening = false;
    }
  }

  private buildUrl() {
    const url = new URL(apiUrl('/ws'));
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return url.toString();
  }

  private scheduleReconnect() {
    if (!this.shouldRun || this.reconnectTimer !== null) return;
    const delay = Math.min(30_000, 1_000 * 2 ** Math.min(this.attempt, 5));
    this.attempt += 1;
    this.reconnectTimer = window.setTimeout(async () => {
      this.reconnectTimer = null;
      if (!this.shouldRun) return;
      if (getRefreshToken()) {
        await this.refresher();
      }
      if (!this.shouldRun) return;
      void this.openSocket();
    }, delay);
  }

  /** Skip the remaining backoff after the network comes back or the app is foregrounded. */
  nudge() {
    if (!this.shouldRun) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    this.clearReconnect();
    void this.openSocket();
  }

  private clearReconnect() {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearConnectTimer() {
    if (this.connectTimer !== null) {
      window.clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      const current = this.ws;
      if (!current || current.readyState !== WebSocket.OPEN) return;
      if (this.lastSeenAt > 0 && Date.now() - this.lastSeenAt > 60_000) {
        // No pong or event for over two heartbeat intervals: treat it as a
        // half-open connection instead of leaving the UI "online" forever.
        try {
          current.close();
        } catch {
          /* onclose handles reconnect */
        }
        return;
      }
      try {
        current.send(JSON.stringify({ type: 'ping' }));
      } catch {
        /* 由 onclose 兜底重连 */
      }
    }, 25_000);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }
}
