import { del, get, set } from 'idb-keyval';
import type { Query } from '@tanstack/react-query';
import type { PersistedClient, Persister } from '@tanstack/react-query-persist-client';

const CACHE_KEY = 'hearth-query-cache';

/**
 * 持久化读缓存到 IndexedDB：冷启动/弱网时先展示上次的会话、消息与列表，
 * 再后台刷新。登出、登录状态过期、切换账号时清空。
 */
export const queryPersister: Persister = {
  persistClient: async (client: PersistedClient) => {
    try {
      await set(CACHE_KEY, client);
    } catch {
      /* IndexedDB 不可用（隐私模式等）时退化为仅内存缓存。 */
    }
  },
  restoreClient: async () => {
    try {
      return await get<PersistedClient>(CACHE_KEY);
    } catch {
      return undefined;
    }
  },
  removeClient: async () => {
    try {
      await del(CACHE_KEY);
    } catch {
      /* ignore */
    }
  },
};

export const QUERY_CACHE_MAX_AGE = 24 * 60 * 60 * 1000;
export const QUERY_CACHE_BUSTER = 'hearth-cache-v1';

const PERSISTED_KEYS = new Set([
  'conversations',
  'messages',
  'conversation',
  'notifications',
  'feedback',
  'forum',
  'projects',
  'project',
  'groups',
  'group',
  'news',
  'releases',
  'announcements',
  'agents',
]);

export function shouldDehydrateQuery(query: Query) {
  if (query.state.status !== 'success') return false;
  const key = query.queryKey[0];
  return typeof key === 'string' && PERSISTED_KEYS.has(key);
}
