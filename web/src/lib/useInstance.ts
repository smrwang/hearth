import { useQuery } from '@tanstack/react-query';
import type { Instance } from '../types';
import { api, API_BASE } from './api';

const INSTANCE_CACHE_KEY = `hearth.instance.v1.${API_BASE}`;

export function readCachedInstance(): Instance | undefined {
  try {
    const raw = window.localStorage.getItem(INSTANCE_CACHE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Instance;
    return parsed && typeof parsed.url === 'string' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function storeCachedInstance(instance: Instance) {
  try {
    window.localStorage.setItem(INSTANCE_CACHE_KEY, JSON.stringify(instance));
  } catch {
    /* 存储被禁用时忽略缓存。 */
  }
}

export function useInstance() {
  return useQuery<Instance>({
    queryKey: ['instance'],
    initialData: readCachedInstance(),
    // 缓存只用于首屏秒开，挂载后立即在后台刷新。
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const instance = await api.get<Instance>('/instance', { auth: false, silent: true });
      storeCachedInstance(instance);
      return instance;
    },
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}
