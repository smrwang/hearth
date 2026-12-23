import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Suspense } from 'react';
import type { Announcement, Conversation, ListResponse, NotificationItem, User } from '../types';
import { appUrl, api, API_BASE, publicAsset } from '../lib/api';
import { useInstance } from '../lib/useInstance';
import { readConversationCache, writeConversationCache } from '../lib/localCache';
import { cx, isStaffRole, userRoleLabels } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { Avatar } from '../components/Avatar';
import { ClientDownloadButton } from '../components/ClientDownloadButton';
import { Button } from '../components/Button';
import { Drawer } from '../components/Drawer';
import { Icon } from '../components/Icon';
import { ForcePasswordChangeModal } from '../components/ForcePasswordChangeModal';
import { toast } from '../lib/toast';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
  adminOnly?: boolean;
  section: 'primary' | 'tools' | 'admin';
}

const NAV_ITEMS: NavItem[] = [
  { to: '/chat', label: '消息', icon: 'chat', section: 'primary' },
  { to: '/feedback', label: '社区反馈', icon: 'feedback', section: 'primary' },
  { to: '/forum', label: '论坛', icon: 'forum', section: 'primary' },
  { to: '/groups', label: '群目录', icon: 'globe', section: 'primary' },
  { to: '/projects', label: '协作', icon: 'projects', section: 'primary' },
  { to: '/notifications', label: '消息中心', icon: 'bell', section: 'primary' },
  { to: '/onboarding', label: '新手向导', icon: 'sparkles', section: 'tools' },
  { to: '/bots', label: '机器人', icon: 'bot', section: 'tools' },
  { to: '/about', label: '关于与说明', icon: 'info', section: 'tools' },
  { to: '/settings', label: '设置', icon: 'settings', section: 'tools' },
  { to: '/admin', label: '管理后台', icon: 'shield', section: 'admin', adminOnly: true },
];

function pageMeta(pathname: string) {
  if (pathname.startsWith('/chat')) return { title: '消息', subtitle: '即时沟通，与伙伴保持同步' };
  if (pathname.startsWith('/feedback')) return { title: '社区反馈', subtitle: '提出问题，参与投票与讨论' };
  if (pathname.startsWith('/forum')) return { title: '论坛', subtitle: '分享经验，交流想法' };
  if (pathname.startsWith('/groups')) return { title: '群目录', subtitle: '发现并加入公开群聊' };
  if (pathname.startsWith('/projects')) return { title: '协作', subtitle: '项目、任务与团队协作' };
  if (pathname.startsWith('/notifications')) return { title: '消息中心', subtitle: '通知归档、站点公告与版本发布' };
  if (pathname.startsWith('/bots') || pathname.startsWith('/agents')) return { title: '机器人', subtitle: '创建身份、配置权限与令牌' };
  if (pathname.startsWith('/onboarding')) return { title: '新手向导', subtitle: '几步把 Hearth 布置成你的团队空间' };
  if (pathname.startsWith('/about')) return { title: '关于与使用说明', subtitle: '了解功能、快速上手与开发接入' };
  if (pathname.startsWith('/guide')) return { title: '上线指南', subtitle: '用自己的域名与 HTTPS 发布 Hearth' };
  if (pathname.startsWith('/settings')) return { title: '设置', subtitle: '账号、偏好与客户端' };
  if (pathname.startsWith('/admin')) return { title: '管理后台', subtitle: '站点配置、成员与内容管理' };
  return { title: 'Hearth', subtitle: 'Chat · Community · Projects' };
}

function badgeText(count: number) {
  return count > 99 ? '99+' : String(count);
}

function socketStatusText(status: 'closed' | 'connecting' | 'open') {
  if (status === 'open') return '实时在线';
  if (status === 'connecting') return '连接中';
  return '实时离线';
}

export function AppShell() {
  const { user, signOut } = useAuth();
  const { status, subscribe } = useSocket();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const nativeBridge = window.hearthShell || window.HearthShell;
  const canSwitchServer = typeof nativeBridge?.switchServer === 'function';
  const lastNotifyRef = useRef<Map<string, number>>(new Map());
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const currentUserRef = useRef<User | null>(user);
  currentUserRef.current = user;

  const meta = pageMeta(location.pathname);
  const isChat = location.pathname.startsWith('/chat');

  const instanceQuery = useInstance();
  const isStaff = isStaffRole(user?.role);
  // 新手向导是服务器部署后的一次性初始化：只对平台管理员开放，完成后永久收起。
  // 实例信息尚未加载时保持隐藏，避免完成向导后导航标签闪一下再消失。
  const setupRequired = user?.role === 'admin' && instanceQuery.data?.setupCompleted === false;

  useEffect(() => {
    if (!user || user.role !== 'user') return;
    const key = `hearth:first-login-hint:${user.id}`;
    if (window.localStorage.getItem(key)) return;
    window.localStorage.setItem(key, '1');
    toast('你的账号暂无建群/项目权限，如需使用请联系管理员。');
  }, [user]);

  useEffect(() => {
    if (!setupRequired) return;
    if (location.pathname === '/onboarding' || location.pathname.startsWith('/guide/')) return;
    navigate('/onboarding', { replace: true });
  }, [location.pathname, navigate, setupRequired]);

  const conversationsQuery = useQuery<ListResponse<Conversation>>({
    queryKey: ['conversations'],
    queryFn: () => api.get<ListResponse<Conversation>>('/conversations', { silent: true }),
    enabled: Boolean(user),
    staleTime: 30 * 1000,
    refetchInterval: status === 'open' ? 30 * 1000 : 12 * 1000,
    initialData: user ? readConversationCache(user.id) : undefined,
    initialDataUpdatedAt: 0,
  });

  useEffect(() => {
    if (user && conversationsQuery.data) writeConversationCache(user.id, conversationsQuery.data);
  }, [conversationsQuery.data, user]);

  const chatUnread = useMemo(
    () => (conversationsQuery.data?.items || []).reduce((total, item) => total + (item.unread || 0), 0),
    [conversationsQuery.data],
  );

  const [dismissedBannerId, setDismissedBannerId] = useState<number | null>(null);
  const announcementsQuery = useQuery<ListResponse<Announcement>>({
    queryKey: ['announcements'],
    queryFn: () => api.get<ListResponse<Announcement>>('/announcements?limit=50', { silent: true }),
    enabled: Boolean(user),
    staleTime: 30 * 1000,
  });

  useEffect(() => {
    if (!user) {
      setDismissedBannerId(null);
      return;
    }
    try {
      const raw = window.localStorage.getItem(`hearth.banner.dismissed.${API_BASE}.${user.id}`);
      setDismissedBannerId(raw ? Number(raw) : null);
    } catch {
      setDismissedBannerId(null);
    }
  }, [user]);

  const bannerNotice = useMemo(() => {
    const items = (announcementsQuery.data?.items || []).filter((item) => item.showBanner);
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
    return items[0] || null;
  }, [announcementsQuery.data]);
  const visibleBanner = bannerNotice && bannerNotice.id !== dismissedBannerId ? bannerNotice : null;

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  const notifyUser = useCallback((title: string, body: string, link?: string) => {
    const now = Date.now();
    const key = link || `${title}\u0000${body}`;
    const last = lastNotifyRef.current.get(key);
    if (last && now - last < 2500) return;
    lastNotifyRef.current.set(key, now);
    if (lastNotifyRef.current.size > 80) {
      for (const [entryKey, timestamp] of lastNotifyRef.current) {
        if (now - timestamp > 60_000) lastNotifyRef.current.delete(entryKey);
      }
    }

    const bridge = window.hearthShell || window.HearthShell;
    if (bridge?.notify) {
      try {
        if (link) bridge.notify(title, body, link);
        else bridge.notify(title, body);
        return;
      } catch {
        /* 外壳调用异常时退回浏览器通知。 */
      }
    }

    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try {
      const notification = new Notification(title, {
        body,
        icon: publicAsset('brand/hearth-icon.svg'),
        tag: link || undefined,
      });
      notification.onclick = () => {
        notification.close();
        window.focus();
        if (link) {
          if (/^https?:\/\//i.test(link)) window.open(link, '_blank', 'noopener,noreferrer');
          else navigateRef.current(link);
        }
      };
    } catch {
      /* 某些移动浏览器禁止直接构造 Notification；静默忽略。 */
    }
  }, []);

  const seenNotificationKey = user ? `hearth.notif-seen.${API_BASE}.${user.id}` : '';
  const lastSeenNotificationRef = useRef<number | null>(null);

  useEffect(() => {
    if (!seenNotificationKey) {
      lastSeenNotificationRef.current = null;
      return;
    }
    try {
      const raw = window.localStorage.getItem(seenNotificationKey);
      const parsed = raw ? Number(raw) : NaN;
      lastSeenNotificationRef.current = Number.isFinite(parsed) ? parsed : null;
    } catch {
      lastSeenNotificationRef.current = null;
    }
  }, [seenNotificationKey]);

  const rememberNotificationId = useCallback(
    (id: number) => {
      if (!seenNotificationKey) return;
      const current = lastSeenNotificationRef.current;
      if (current !== null && id <= current) return;
      lastSeenNotificationRef.current = id;
      try {
        window.localStorage.setItem(seenNotificationKey, String(id));
      } catch {
        /* 存储不可用时忽略，仅影响本次会话去重。 */
      }
    },
    [seenNotificationKey],
  );

  // 轮询兜底：WebSocket 断开或重连间隙里产生的新通知，仍会交给客户端外壳。
  const deliveryQuery = useQuery<ListResponse<NotificationItem>>({
    queryKey: ['notifications', 'delivery-feed', user?.id],
    queryFn: () =>
      api.get<ListResponse<NotificationItem>>('/notifications?unread=1&limit=20', { silent: true }),
    enabled: Boolean(user),
    staleTime: 10 * 1000,
    refetchInterval: status === 'open' ? 15 * 1000 : 10 * 1000,
    refetchOnWindowFocus: true,
  });

  // 未读数直接复用通知列表接口的 total，少一次启动请求。
  const notificationUnread = deliveryQuery.data?.total || 0;
  useEffect(() => {
    const total = chatUnread + notificationUnread;
    document.title = total > 0 ? `(${total > 99 ? '99+' : total}) Hearth` : 'Hearth · Chat · Community · Projects';
  }, [chatUnread, notificationUnread]);

  useEffect(() => {
    if (!user || !deliveryQuery.isSuccess) return;
    const items = deliveryQuery.data?.items || [];
    const sorted = [...items].sort((a, b) => a.id - b.id);
    const last = lastSeenNotificationRef.current;
    if (last === null) {
      // 首次启用本地通知时记录基线，避免回放全部历史未读；没有未读时从 0 起算。
      rememberNotificationId(sorted.length > 0 ? sorted[sorted.length - 1].id : 0);
      return;
    }
    if (sorted.length === 0) return;
    const fresh = sorted.filter((item) => item.id > last);
    if (fresh.length === 0) return;
    for (const item of fresh) {
      notifyUser(item.title, item.body, item.link);
    }
    rememberNotificationId(sorted[sorted.length - 1].id);
  }, [deliveryQuery.data, deliveryQuery.isSuccess, notifyUser, rememberNotificationId, user]);

  const handleSocketMessage = useCallback(
    (message: { type: string; data?: unknown }) => {
      const invalidate = (queryKey: Array<string | number>) => {
        void queryClient.invalidateQueries({ queryKey });
      };

      switch (message.type) {
        case 'message.created': {
          const data = message.data as
            | { sender?: User; conversationId?: number; content?: string; deletedAt?: string; attachments?: { name: string; mime: string }[] }
            | undefined;
          if (typeof data?.conversationId === 'number') {
            invalidate(['messages', data.conversationId]);
          } else {
            invalidate(['messages']);
          }
          invalidate(['conversations']);
          // 系统通知统一走 notification.created / 轮询兜底，避免 message.created 与
          // notification.created 两条路径重复弹窗。
          break;
        }
        case 'message.updated':
        case 'message.deleted': {
          const conversationId = (message.data as { conversationId?: number } | undefined)?.conversationId;
          if (typeof conversationId === 'number') {
            invalidate(['messages', conversationId]);
            invalidate(['pinned', conversationId]);
          } else {
            invalidate(['messages']);
            invalidate(['pinned']);
          }
          invalidate(['conversations']);
          break;
        }
        case 'member.updated':
          invalidate(['group']);
          break;
        case 'group.deleted':
        case 'member.removed': {
          const data = message.data as { groupId?: number; conversationId?: number } | undefined;
          invalidate(['conversations']);
          invalidate(['groups']);
          invalidate(['group']);
          const currentId = new URLSearchParams(location.search).get('c');
          if (location.pathname === '/chat' && data?.conversationId && currentId === String(data.conversationId)) {
            toast(message.type === 'group.deleted' ? '群聊已解散，已退出当前会话。' : '你已被移出该群聊。', 'info');
            navigateRef.current('/chat', { replace: true });
          }
          break;
        }
        case 'conversation.created':
          invalidate(['conversations']);
          break;
        case 'conversation.read':
          invalidate(['conversations']);
          invalidate(['conversation']);
          break;
        case 'group.updated':
          invalidate(['conversations']);
          invalidate(['conversation']);
          invalidate(['group']);
          invalidate(['groups']);
          break;
        case 'task.created':
        case 'task.updated':
        case 'task.deleted':
          invalidate(['tasks']);
          invalidate(['project']);
          invalidate(['projects']);
          break;
        case 'feedback.updated':
          invalidate(['feedback']);
          invalidate(['feedback-detail']);
          break;
        case 'notification.created': {
          const data = message.data as NotificationItem | undefined;
          invalidate(['notifications']);
          if (data) {
            notifyUser(data.title, data.body, data.link);
            rememberNotificationId(data.id);
          }
          break;
        }
        default:
          break;
      }
    },
    [notifyUser, queryClient, rememberNotificationId, location],
  );

  const handlerRef = useRef(handleSocketMessage);
  useEffect(() => {
    handlerRef.current = handleSocketMessage;
  }, [handleSocketMessage]);

  useEffect(() => {
    return subscribe((message) => handlerRef.current(message));
  }, [subscribe]);

  if (!user) return null;

  const handleLogout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  const visibleNav = NAV_ITEMS.filter((item) => {
    if (item.to === '/onboarding') return setupRequired;
    if (item.to === '/projects') return isStaff;
    return true;
  });
  const primaryNav = visibleNav.filter((item) => item.section === 'primary');
  const toolNav = visibleNav.filter((item) => item.section === 'tools' && !item.adminOnly);
  const adminNav = visibleNav.filter((item) => item.adminOnly && user.role === 'admin');
  const serverName = instanceQuery.data?.name || 'Hearth';
  const serverLogo = instanceQuery.data?.logo;
  const displayName = user.displayName || user.username;

  const badgeFor = (to: string) => {
    if (to === '/chat') return chatUnread;
    if (to === '/notifications') return notificationUnread;
    return 0;
  };

  const renderNavLink = (item: NavItem, onNavigate?: () => void) => {
    const badge = badgeFor(item.to);
    return (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.end}
        onClick={onNavigate}
        className={({ isActive }) => cx('nav-item', isActive && 'is-active')}
      >
        <span className="nav-icon">
          <Icon name={item.icon} size={20} />
        </span>
        <span className="nav-label">{item.label}</span>
        {badge > 0 && <span className="nav-badge">{badgeText(badge)}</span>}
      </NavLink>
    );
  };

  const serverBlock = (
    <div className="server-block" title={instanceQuery.data?.url || appUrl('')}>
      {serverLogo ? (
        <img className="server-block-logo" src={serverLogo} alt="" />
      ) : (
        <span className="server-block-icon">
          <Icon name="globe" size={16} />
        </span>
      )}
      <span className="server-block-copy">
        <strong>{serverName}</strong>
        <small>{instanceQuery.data?.url || appUrl('')}</small>
      </span>
    </div>
  );

  const mobileDrawerTitle = (
    <span className="mobile-brand">
      <img src={publicAsset('brand/hearth-icon.svg')} alt="" />
      <span>Hearth</span>
    </span>
  );

  const bottomTabs = [
    { to: '/chat', label: '消息', icon: 'chat', badge: chatUnread },
    { to: '/feedback', label: '反馈', icon: 'feedback', badge: 0 },
    { to: '/notifications', label: '通知', icon: 'bell', badge: notificationUnread },
  ];
  const bottomRoutes = bottomTabs.map((tab) => tab.to);
  const moreActive = !bottomRoutes.some(
    (prefix) => location.pathname === prefix || location.pathname.startsWith(`${prefix}/`),
  );
  const drawerPrimaryNav = primaryNav.filter((item) => !bottomRoutes.includes(item.to));
  const drawerToolNav = toolNav.filter((item) => item.to !== '/settings');

  const mobileDrawer = (
    <Drawer
      open={drawerOpen}
      onClose={() => setDrawerOpen(false)}
      title={mobileDrawerTitle}
      side="left"
      width={306}
      footer={
        <div className="mobile-drawer-footer">
          <ClientDownloadButton className="block-btn" />
          <Link to="/settings" className="mobile-drawer-user" onClick={() => setDrawerOpen(false)}>
            <Avatar name={displayName} src={user.avatar} size={40} />
            <span>
              <strong>{displayName}</strong>
              <small>
                @{user.username} · {userRoleLabels[user.role] || user.role}
              </small>
            </span>
          </Link>
          {canSwitchServer && (
            <Button
              variant="secondary"
              size="sm"
              className="block-btn"
              icon={<Icon name="globe" size={15} />}
              onClick={() => {
                setDrawerOpen(false);
                try {
                  void nativeBridge?.switchServer?.();
                } catch {
                  /* The connect page is the native shell's responsibility. */
                }
              }}
            >
              更换服务器
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            className="block-btn"
            icon={<Icon name="logout" size={15} />}
            onClick={() => {
              setDrawerOpen(false);
              void handleLogout();
            }}
          >
            退出登录
          </Button>
        </div>
      }
    >
      <div className="mobile-drawer-server">{serverBlock}</div>
      <div className="mobile-drawer-section-label">浏览</div>
      <nav className="mobile-drawer-nav">{drawerPrimaryNav.map((item) => renderNavLink(item, () => setDrawerOpen(false)))}</nav>
      <div className="mobile-drawer-section-label">连接</div>
      <nav className="mobile-drawer-nav">{drawerToolNav.map((item) => renderNavLink(item, () => setDrawerOpen(false)))}</nav>
      {adminNav.length > 0 && (
        <>
          <div className="mobile-drawer-section-label">管理</div>
          <nav className="mobile-drawer-nav">
            {adminNav.map((item) => renderNavLink(item, () => setDrawerOpen(false)))}
          </nav>
        </>
      )}
      <div className="mobile-drawer-note">
        <span className={cx('socket-dot', status === 'open' && 'is-open')} />
        {socketStatusText(status)}
      </div>
    </Drawer>
  );

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <img className="brand-icon" src={publicAsset('brand/hearth-icon.svg')} alt="Hearth" />
          <div className="brand-copy">
            <span className="brand-name">Hearth</span>
            <span className="brand-tagline">Chat · Community · Projects</span>
          </div>
        </div>

        <div className="sidebar-server">{serverBlock}</div>

        <nav className="sidebar-nav" aria-label="主导航">
          <div className="nav-section-label">空间</div>
          {primaryNav.map((item) => renderNavLink(item))}
          <div className="nav-section-label">连接</div>
          {toolNav.map((item) => renderNavLink(item))}
          {adminNav.length > 0 && (
            <>
              <div className="nav-section-label">管理</div>
              {adminNav.map((item) => renderNavLink(item))}
            </>
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <Avatar name={displayName} src={user.avatar} size={38} />
            <div className="sidebar-user-copy">
              <strong>{displayName}</strong>
              <span>
                @{user.username} · {userRoleLabels[user.role] || user.role}
              </span>
            </div>
            <button type="button" className="icon-btn sidebar-logout" onClick={() => void handleLogout()} aria-label="退出登录" title="退出登录">
              <Icon name="logout" size={17} />
            </button>
          </div>
          <div className="sidebar-connection">
            <span className={cx('socket-dot', status === 'open' && 'is-open')} />
            <span>{socketStatusText(status)}</span>
          </div>
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <div className="topbar-title">
            <h1>{meta.title}</h1>
            <p>{meta.subtitle}</p>
          </div>

          <div className="topbar-actions">
            <ClientDownloadButton className="topbar-download-trigger" />
            <span className={cx('socket-pill', `is-${status}`)} title={`WebSocket：${socketStatusText(status)}`}>
              <span className="socket-dot" />
              <span className="socket-pill-text">{socketStatusText(status)}</span>
            </span>

            <div className="topbar-server" title={instanceQuery.data?.url || appUrl('')}>
              {serverLogo ? (
                <img src={serverLogo} alt="" />
              ) : (
                <Icon name="globe" size={16} />
              )}
              <span>{serverName}</span>
            </div>

            <Link to="/notifications" className="topbar-icon-btn" aria-label={`消息中心${notificationUnread > 0 ? `，${notificationUnread} 条未读` : ''}`}>
              <Icon name="bell" size={19} />
              {notificationUnread > 0 && <span className="topbar-badge">{badgeText(notificationUnread)}</span>}
            </Link>

            <Link to="/settings" className="topbar-user" aria-label="账号设置">
              <Avatar name={displayName} src={user.avatar} size={34} />
              <span className="topbar-user-copy">
                <strong>{displayName}</strong>
                <small>{userRoleLabels[user.role] || user.role}</small>
              </span>
            </Link>
          </div>
        </header>

        {visibleBanner && (
          <div className="announcement-banner" role="region" aria-label="站点公告">
            <Link to="/notifications?tab=announcements" className="announcement-banner-content">
              <span className="tag tag-brand">公告</span>
              <strong>{visibleBanner.title}</strong>
              <span className="announcement-banner-body">{visibleBanner.body}</span>
            </Link>
            <button
              type="button"
              className="announcement-banner-close"
              aria-label="关闭公告横幅"
              onClick={() => {
                setDismissedBannerId(visibleBanner.id);
                try {
                  window.localStorage.setItem(`hearth.banner.dismissed.${API_BASE}.${user.id}`, String(visibleBanner.id));
                } catch {
                  /* 仅影响关闭记忆。 */
                }
              }}
            >
              <Icon name="close" size={17} />
            </button>
          </div>
        )}

        <main className={cx('app-content', isChat && 'is-chat')}>
          <Suspense fallback={<div className="page-loading" role="status"><span className="spinner" aria-hidden="true" /></div>}><Outlet /></Suspense>
        </main>
        <ForcePasswordChangeModal open={Boolean(user.mustChangePassword)} />
      </div>

      <nav className="mobile-tabs" aria-label="移动端导航">
        {bottomTabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            className={({ isActive }) => cx('mobile-tab', isActive && 'is-active')}
          >
            <span className="mobile-tab-icon">
              <Icon name={tab.icon} size={21} />
              {tab.badge > 0 && <span className="mobile-tab-badge">{badgeText(tab.badge)}</span>}
            </span>
            <span>{tab.label}</span>
          </NavLink>
        ))}
        <button
          type="button"
          className={cx('mobile-tab', moreActive && 'is-active')}
          onClick={() => setDrawerOpen(true)}
          aria-label="打开更多导航"
        >
          <span className="mobile-tab-icon">
            <Icon name="menu" size={21} />
          </span>
          <span>更多</span>
        </button>
      </nav>

      {mobileDrawer}
    </div>
  );
}

export function AppHeaderExtra({ children }: { children: ReactNode }) {
  return <div className="page-header-extra">{children}</div>;
}
