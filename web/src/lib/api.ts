import type { AuthTokens, ListResponse, User } from '../types';
import { toast } from './toast';

function readNativeServerBase(): string {
  if (typeof window === 'undefined') return '';
  const bridge = window.hearthShell || window.HearthShell;
  if (!bridge || typeof bridge.getServer !== 'function') return '';
  try {
    const value = bridge.getServer().trim().replace(/\/+$/, '');
    return /^https?:\/\//i.test(value) ? value : '';
  } catch {
    return '';
  }
}

/** Native bundled shells supply the server base at runtime; browsers fall back to same-origin. */
export const NATIVE_SERVER_BASE = readNativeServerBase();
export const IS_NATIVE_SHELL = Boolean(NATIVE_SERVER_BASE);

function shortHash(value: string): string {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
}

// The bundled frontend shares one localhost-like origin for every server, so
// auth state must be namespaced per server; otherwise switching servers leaks
// the previous session's tokens into the next backend.
const storagePrefix = IS_NATIVE_SHELL ? `hearth.native.${shortHash(NATIVE_SERVER_BASE)}.` : '';

// 令牌保存在 localStorage；为守住这条边界，界面不得渲染远程/不可信 HTML，也不得引入 dangerouslySetInnerHTML。
export const STORAGE_KEYS = {
  accessToken: `${storagePrefix}accessToken`,
  refreshToken: `${storagePrefix}refreshToken`,
  user: `${storagePrefix}user`,
} as const;

export const AUTH_EXPIRED_EVENT = 'hearth:auth-expired';

const appBase = import.meta.env.BASE_URL || '/';
const publicBase = NATIVE_SERVER_BASE || new URL(appBase, window.location.origin).toString().replace(/\/+$/, '');
const defaultApiBase = `${publicBase}/api/v1`;

export const PUBLIC_BASE = publicBase;
export const API_BASE = (import.meta.env.VITE_API_BASE?.trim() || defaultApiBase).replace(/\/+$/, '');

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

interface RequestOptions {
  method?: HttpMethod;
  body?: unknown;
  form?: FormData;
  auth?: boolean;
  silent?: boolean;
  headers?: Record<string, string>;
}

type ApiCallOptions = Pick<RequestOptions, 'auth' | 'silent' | 'headers'>;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* 隐私模式或存储受限时仍允许本次会话使用内存状态。 */
  }
}

function removeStorage(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* noop */
  }
}

export function getAccessToken() {
  return readStorage(STORAGE_KEYS.accessToken);
}

export function getRefreshToken() {
  return readStorage(STORAGE_KEYS.refreshToken);
}

export function setTokens(accessToken: string, refreshToken: string) {
  writeStorage(STORAGE_KEYS.accessToken, accessToken);
  writeStorage(STORAGE_KEYS.refreshToken, refreshToken);
}

export function clearTokens() {
  removeStorage(STORAGE_KEYS.accessToken);
  removeStorage(STORAGE_KEYS.refreshToken);
}

export function readStoredUser(): User | null {
  const raw = readStorage(STORAGE_KEYS.user);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as User;
  } catch {
    return null;
  }
}

export function storeUser(user: User | null) {
  if (user) writeStorage(STORAGE_KEYS.user, JSON.stringify(user));
  else removeStorage(STORAGE_KEYS.user);
}

function clearLocalSession() {
  clearTokens();
  storeUser(null);
}

/** 清除本地登录状态并通知 AuthProvider。返回是否确实清除了令牌。 */
export function expireSession() {
  const hadTokens = Boolean(getAccessToken() || getRefreshToken());
  clearLocalSession();
  if (hadTokens && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
  }
  return hadTokens;
}

export function apiUrl(path: string) {
  if (/^https?:\/\//i.test(path)) return path;
  const joined = `${API_BASE}/${path.replace(/^\/+/, '')}`;
  if (/^https?:\/\//i.test(joined)) return joined;
  return new URL(joined, window.location.origin).toString();
}

/** 站点公开资源地址（自动跟随 Vite base 子路径）。 */
export function publicAsset(path: string) {
  return `${appBase}${path.replace(/^\/+/, '')}`;
}

/** 服务器公开根地址（含部署子路径）；后端返回绝对 URL 时优先直接使用。 */
export function appUrl(path: string) {
  if (/^https?:\/\//i.test(path)) return path;
  return `${publicBase}/${path.replace(/^\/+/, '')}`;
}

/** 服务器根路径 URL（不含 API 版本前缀）。 */
export function serverUrl(path: string) {
  if (/^https?:\/\//i.test(path)) return path;
  return `${publicBase}/${path.replace(/^\/+/, '')}`;
}

export function queryString(params: Record<string, string | number | boolean | null | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export type RefreshOutcome = 'ok' | 'invalid' | 'offline';

let refreshPromise: Promise<RefreshOutcome> | null = null;

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function performRefresh(): Promise<RefreshOutcome> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return 'invalid';
  let response: Response;
  try {
    response = await fetchWithTimeout(apiUrl('/auth/refresh'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    }, 15_000);
  } catch {
    // Temporary network loss must not destroy a valid local session.
    return 'offline';
  }
  const text = await response.text().catch(() => '');
  let data: (Partial<AuthTokens> & { error?: { code?: string } }) | null = null;
  try {
    data = JSON.parse(text) as Partial<AuthTokens> & { error?: { code?: string } };
  } catch {
    // HTML challenge pages and gateway error pages are transient: keep tokens.
    return 'offline';
  }
  if (!response.ok) {
    const code = data?.error?.code || '';
    if ((response.status === 401 && code === 'invalid_refresh_token') ||
        (response.status === 403 && code === 'account_disabled')) {
      expireSession();
      return 'invalid';
    }
    return 'offline';
  }
  if (!data?.accessToken || !data?.refreshToken) {
    // A 200 response without token fields is a broken gateway/backend, not proof
    // that the user's session was revoked.
    return 'offline';
  }
  setTokens(data.accessToken, data.refreshToken);
  return 'ok';
}

/** 刷新 access token。并发调用共享同一个请求；refresh 轮换后立即写回 localStorage。 */
export function refreshAccessToken(): Promise<RefreshOutcome> {
  if (!refreshPromise) {
    refreshPromise = performRefresh().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

function httpErrorFallback(status: number) {
  const fallback: Record<number, string> = {
    400: '请求参数有误，请检查后重试。',
    401: '请先登录后再继续。',
    403: '没有权限执行此操作。',
    404: '请求的资源不存在。',
    409: '操作与现有数据冲突，请刷新后重试。',
    429: '操作过于频繁，请稍后再试。',
    500: '服务器内部错误，请稍后重试。',
    502: '服务暂时不可用（502），请稍后重试。',
    503: '服务暂时不可用（503），请稍后重试。',
    504: '服务器响应超时（504），请稍后重试。',
  };
  return fallback[status] || `请求失败（HTTP ${status}）。`;
}

async function readApiError(response: Response) {
  let code = `http_${response.status}`;
  let message = '';
  try {
    const data = (await response.json()) as { error?: { code?: string; message?: string } };
    if (data?.error?.code) code = data.error.code;
    if (data?.error?.message) message = data.error.message;
  } catch {
    /* 非 JSON 错误响应 */
  }
  if (!message && [403, 429, 503].includes(response.status) &&
      (response.headers.get('content-type') || '').toLowerCase().includes('text/html')) {
    return new ApiError(response.status, 'waf_blocked', '请求被站点防火墙、网关或 Cloudflare 拦截，请刷新页面或切换网络后重试。');
  }
  return new ApiError(response.status, code, message || httpErrorFallback(response.status));
}

async function perform<T>(
  path: string,
  options: RequestOptions,
  auth: boolean,
  canRetry: boolean,
): Promise<T> {
  const headers = new Headers(options.headers);
  const accessToken = getAccessToken();
  if (auth && accessToken) headers.set('Authorization', `Bearer ${accessToken}`);

  let body: BodyInit | undefined;
  if (options.form) {
    body = options.form;
  } else if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetchWithTimeout(apiUrl(path), {
      method: options.method || 'GET',
      headers,
      body,
      credentials: 'same-origin',
    }, options.form ? 300_000 : 20_000);
  } catch (fetchError) {
    const timeout = fetchError instanceof DOMException && fetchError.name === 'AbortError';
    const message = timeout
      ? '请求超时，请检查网络后重试。'
      : '网络连接失败，请检查网络或服务器地址后重试。';
    const error = new ApiError(0, timeout ? 'timeout' : 'network_error', message);
    if (!options.silent) toast(message, 'error');
    throw error;
  }

  if (response.status === 401 && auth && canRetry && path !== '/auth/refresh') {
    const refreshed = await refreshAccessToken();
    if (refreshed === 'ok') return perform<T>(path, options, auth, false);
    if (refreshed === 'offline') {
      const message = '网络暂时不可用，登录状态已保留，请检查网络后重试。';
      const error = new ApiError(0, 'network_error', message);
      if (!options.silent) toast(message, 'error');
      throw error;
    }
  }

  if (!response.ok) {
    const error = await readApiError(response);
    if (response.status === 401 && auth) {
      expireSession();
    } else if (!options.silent) {
      toast(error.message, 'error');
    }
    throw error;
  }

  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  // A 200 HTML body is usually a Cloudflare/WAF verification page or a gateway
  // login page, never an API payload. Returning it as data can silently create
  // an empty list or corrupt tokens, so fail loudly instead.
  if (contentType.includes('text/html') || /^\s*</.test(text)) {
    const error = new ApiError(response.status, 'unexpected_response', '站点返回了网页而不是接口数据，可能是防火墙或网关拦截，请稍后重试。');
    if (!options.silent) toast(error.message, 'error');
    throw error;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    const error = new ApiError(response.status, 'invalid_response', '服务器返回了无法识别的数据，请稍后重试。');
    if (!options.silent) toast(error.message, 'error');
    throw error;
  }
}

export const api = {
  get<T>(path: string, options: ApiCallOptions = {}) {
    return perform<T>(path, { ...options, method: 'GET' }, options.auth ?? true, true);
  },
  post<T>(path: string, body?: unknown, options: ApiCallOptions = {}) {
    return perform<T>(path, { ...options, method: 'POST', body }, options.auth ?? true, true);
  },
  patch<T>(path: string, body?: unknown, options: ApiCallOptions = {}) {
    return perform<T>(path, { ...options, method: 'PATCH', body }, options.auth ?? true, true);
  },
  delete<T>(path: string, options: ApiCallOptions = {}) {
    return perform<T>(path, { ...options, method: 'DELETE' }, options.auth ?? true, true);
  },
  upload<T>(file: File, options: ApiCallOptions = {}) {
    const form = new FormData();
    form.append('file', file);
    return perform<T>(path('/attachments'), { ...options, method: 'POST', form }, options.auth ?? true, true);
  },
};

function path(value: string) {
  return value.startsWith('/') ? value : `/${value}`;
}

export type { ListResponse };
