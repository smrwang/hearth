import { API_BASE } from './api';
import type { Conversation, ListResponse } from '../types';

const CONVERSATION_CACHE_PREFIX = `hearth.conversations.v1.${API_BASE}.`;

export function readConversationCache(userId: number): ListResponse<Conversation> | undefined {
  try {
    const raw = window.localStorage.getItem(`${CONVERSATION_CACHE_PREFIX}${userId}`);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as ListResponse<Conversation>;
    if (!parsed || !Array.isArray(parsed.items)) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

export function writeConversationCache(userId: number, value: ListResponse<Conversation>) {
  try {
    window.localStorage.setItem(`${CONVERSATION_CACHE_PREFIX}${userId}`, JSON.stringify(value));
  } catch {
    /* 磁盘配额不足时忽略缓存。 */
  }
}

/** 退出登录 / 登录状态过期时清除，避免共享设备残留会话标题与预览。 */
export function clearConversationCaches() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(CONVERSATION_CACHE_PREFIX)) keys.push(key);
    }
    keys.forEach((key) => window.localStorage.removeItem(key));
  } catch {
    /* ignore */
  }
}
