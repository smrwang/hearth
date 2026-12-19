import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Announcement,
  ListResponse,
  NotificationItem,
  Release,
} from '../types';
import { api, queryString, appUrl } from '../lib/api';
import { copyToClipboard } from '../lib/clipboard';
import {
  cx,
  formatBytes,
  formatDateTime,
  formatShortDateTime,
  notificationTypeLabel,
  platformLabels,
} from '../lib/format';
import { toast } from '../lib/toast';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { Segmented } from '../components/FormField';
import { Icon } from '../components/Icon';
import { EmptyState, ErrorState, LoadingState } from '../components/States';

type Tab = 'notifications' | 'announcements' | 'releases';

const NOTIFICATION_PAGE_SIZE = 30;

function notificationIcon(type: string) {
  if (type.includes('mention')) return 'at';
  if (type.includes('message')) return 'chat';
  if (type.includes('task') || type.includes('project')) return 'task';
  if (type.includes('feedback')) return 'feedback';
  if (type.includes('forum')) return 'forum';
  if (type.includes('announcement') || type.includes('release')) return 'bell';
  return 'bell';
}

function resolveDownloadUrl(url: string) {
  return /^https?:\/\//i.test(url) ? url : appUrl(url);
}

function ReleaseCard({ release }: { release: Release }) {
  async function copyChecksum(value: string, label: string) {
    const ok = await copyToClipboard(value);
    toast(ok ? `${label} 已复制` : '复制失败，请手动选择文本复制。', ok ? 'success' : 'error');
  }

  return (
    <article className="release-card">
      <header className="release-header">
        <div>
          <h3>{release.version}</h3>
          <p>
            {release.createdBy?.displayName || release.createdBy?.username || '系统'}
            <span>·</span>
            {formatDateTime(release.createdAt)}
          </p>
        </div>
        <span className="tag tag-brand">版本发布</span>
      </header>
      {release.notes && <p className="release-notes">{release.notes}</p>}
      {release.assets?.length > 0 ? (
        <div className="release-assets">
          {release.assets.map((asset, index) => (
            <div className="release-asset" key={`${asset.platform}-${asset.url}-${index}`}>
              <div className="release-asset-head">
                <span className="release-platform">
                  <Icon name="download" size={14} />
                  {platformLabels[asset.platform] || asset.platform}
                </span>
                <a
                  className="btn btn-secondary btn-sm"
                  href={resolveDownloadUrl(asset.url)}
                  download
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Icon name="download" size={14} />
                  <span className="btn-label">下载{asset.size !== undefined ? `（${formatBytes(asset.size)}）` : ''}</span>
                </a>
              </div>
              {asset.sha256 && (
                <div className="checksum-row">
                  <span className="checksum-label">SHA-256</span>
                  <code className="checksum-value">{asset.sha256}</code>
                  <button
                    type="button"
                    className="icon-btn checksum-copy"
                    onClick={() => void copyChecksum(asset.sha256 as string, '校验值')}
                    title="复制校验值"
                    aria-label="复制校验值"
                  >
                    <Icon name="copy" size={14} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="muted-text">此版本暂未附带可下载文件。</p>
      )}
    </article>
  );
}

function AnnouncementCard({ announcement }: { announcement: Announcement }) {
  return (
    <article className={cx('announcement-card', announcement.pinned && 'is-pinned')}>
      <header className="announcement-header">
        <div>
          <h3>
            {announcement.pinned && <Icon name="pin" size={15} />}
            {announcement.title}
          </h3>
          <p>
            {announcement.author?.displayName || announcement.author?.username || '系统'}
            <span>·</span>
            {formatDateTime(announcement.createdAt)}
          </p>
        </div>
        {announcement.pinned && <span className="tag tag-brand">置顶</span>}
      </header>
      <p className="announcement-body">{announcement.body}</p>
    </article>
  );
}

export function NotificationsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const tab: Tab =
    tabParam === 'announcements' || tabParam === 'releases' ? tabParam : 'notifications';
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);

  const setTab = (next: Tab) => {
    if (next === 'notifications') setSearchParams({}, { replace: true });
    else setSearchParams({ tab: next }, { replace: true });
  };

  const notificationsQuery = useInfiniteQuery({
    queryKey: ['notifications', 'list', unreadOnly ? 1 : 0],
    queryFn: ({ pageParam }) =>
      api.get<ListResponse<NotificationItem>>(
        `/notifications${queryString({
          unread: unreadOnly ? 1 : undefined,
          limit: NOTIFICATION_PAGE_SIZE,
          offset: pageParam,
        })}`,
        { silent: true },
      ),
    initialPageParam: 0,
    getNextPageParam: (lastPage, pages) => {
      if (lastPage.items.length < NOTIFICATION_PAGE_SIZE) return undefined;
      if (lastPage.total !== undefined) {
        const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
        if (loaded >= lastPage.total) return undefined;
      }
      return pages.reduce((sum, page) => sum + page.items.length, 0);
    },
    enabled: tab === 'notifications',
    staleTime: 5 * 1000,
  });

  const unreadQuery = useQuery<{ count: number }>({
    queryKey: ['notifications', 'unread-count'],
    queryFn: () => api.get<{ count: number }>('/notifications/unread-count', { silent: true }),
    staleTime: 10 * 1000,
  });

  const announcementsQuery = useQuery<ListResponse<Announcement>>({
    queryKey: ['announcements'],
    queryFn: () => api.get<ListResponse<Announcement>>('/announcements?limit=50', { silent: true }),
    enabled: tab === 'announcements',
    staleTime: 30 * 1000,
  });

  const releasesQuery = useQuery<ListResponse<Release>>({
    queryKey: ['releases'],
    queryFn: () => api.get<ListResponse<Release>>('/releases?limit=50', { silent: true }),
    enabled: tab === 'releases',
    staleTime: 30 * 1000,
  });

  const notifications = useMemo(
    () => (notificationsQuery.data?.pages || []).flatMap((page) => page.items || []),
    [notificationsQuery.data],
  );

  async function markRead(ids: number[]) {
    if (ids.length === 0) return;
    try {
      await api.post('/notifications/read', { ids }, { silent: true });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    } catch {
      toast('标记已读失败，请稍后重试。', 'error');
    }
  }

  async function markAllRead() {
    setMarkingAll(true);
    try {
      await api.post('/notifications/read', { all: true }, { silent: true });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      toast('全部通知已标为已读', 'success');
    } catch {
      toast('标记全部已读失败，请稍后重试。', 'error');
    } finally {
      setMarkingAll(false);
    }
  }

  function openNotification(item: NotificationItem) {
    if (!item.read) void markRead([item.id]);
    if (!item.link) return;
    if (/^https?:\/\//i.test(item.link)) {
      window.open(item.link, '_blank', 'noopener,noreferrer');
    } else {
      navigate(item.link);
    }
  }

  const unreadCount = unreadQuery.data?.count || 0;

  return (
    <div className="page notifications-page">
      <div className="page-heading">
        <div>
          <h1>消息中心</h1>
          <p>查看与你相关的通知，以及公告和版本发布归档。</p>
        </div>
      </div>

      <div className="page-toolbar notifications-toolbar">
        <Segmented<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'notifications', label: '通知', count: unreadCount || undefined },
            { value: 'announcements', label: '公告' },
            { value: 'releases', label: '发布' },
          ]}
        />
      </div>

      {tab === 'notifications' && (
        <section className="panel notification-panel">
          <div className="panel-toolbar">
            <div className="toolbar-group">
              <button
                type="button"
                className={cx('filter-chip', !unreadOnly && 'is-active')}
                onClick={() => setUnreadOnly(false)}
              >
                全部
              </button>
              <button
                type="button"
                className={cx('filter-chip', unreadOnly && 'is-active')}
                onClick={() => setUnreadOnly(true)}
              >
                仅未读
                {unreadCount > 0 && <span className="filter-count">{unreadCount > 99 ? '99+' : unreadCount}</span>}
              </button>
            </div>
            <Button
              variant="secondary"
              size="sm"
              loading={markingAll}
              disabled={unreadCount === 0}
              icon={<Icon name="check" size={15} />}
              onClick={() => void markAllRead()}
            >
              全部已读
            </Button>
          </div>

          {notificationsQuery.isLoading ? (
            <LoadingState label="正在加载通知…" />
          ) : notificationsQuery.isError ? (
            <ErrorState error={notificationsQuery.error} onRetry={() => void notificationsQuery.refetch()} />
          ) : notifications.length === 0 ? (
            <EmptyState
              icon="bell"
              title={unreadOnly ? '没有未读通知' : '暂时没有通知'}
              description={unreadOnly ? '所有通知都已处理完毕。' : '有人提及你、任务状态变化或站点发布新公告时，会在这里出现。'}
            />
          ) : (
            <>
              <ul className="notification-list">
                {notifications.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={cx('notification-item', !item.read && 'is-unread')}
                      onClick={() => openNotification(item)}
                    >
                      <span className={cx('notification-icon', `type-${notificationTypeLabel(item.type)}`)}>
                        {item.actor ? (
                          <Avatar
                            name={item.actor.displayName || item.actor.username}
                            src={item.actor.avatar}
                            size={36}
                          />
                        ) : (
                          <Icon name={notificationIcon(item.type)} size={18} />
                        )}
                      </span>
                      <span className="notification-copy">
                        <span className="notification-title">
                          <strong>{item.title}</strong>
                          {!item.read && <span className="unread-dot" aria-label="未读" />}
                          <small>{formatShortDateTime(item.createdAt)}</small>
                        </span>
                        <span className="notification-body">{item.body}</span>
                        <span className="notification-type">{notificationTypeLabel(item.type)}</span>
                      </span>
                      {item.link && <Icon name="chevron-right" size={16} />}
                    </button>
                  </li>
                ))}
              </ul>
              {notificationsQuery.hasNextPage && (
                <div className="load-more-wrap">
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={notificationsQuery.isFetchingNextPage}
                    onClick={() => void notificationsQuery.fetchNextPage()}
                  >
                    {notificationsQuery.isFetchingNextPage ? '正在加载…' : '加载更多通知'}
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {tab === 'announcements' && (
        <section className="stack-list">
          {announcementsQuery.isLoading ? (
            <LoadingState label="正在加载公告…" />
          ) : announcementsQuery.isError ? (
            <ErrorState error={announcementsQuery.error} onRetry={() => void announcementsQuery.refetch()} />
          ) : (announcementsQuery.data?.items || []).length === 0 ? (
            <EmptyState icon="bell" title="还没有公告" description="站点公告会在这里发布。" />
          ) : (
            (announcementsQuery.data?.items || []).map((announcement) => (
              <AnnouncementCard announcement={announcement} key={announcement.id} />
            ))
          )}
        </section>
      )}

      {tab === 'releases' && (
        <section className="stack-list">
          {releasesQuery.isLoading ? (
            <LoadingState label="正在加载版本发布…" />
          ) : releasesQuery.isError ? (
            <ErrorState error={releasesQuery.error} onRetry={() => void releasesQuery.refetch()} />
          ) : (releasesQuery.data?.items || []).length === 0 ? (
            <EmptyState icon="download" title="还没有版本发布" description="新版本发布后会在这里提供下载地址和校验值。" />
          ) : (
            (releasesQuery.data?.items || []).map((release) => (
              <ReleaseCard release={release} key={release.id} />
            ))
          )}
        </section>
      )}
    </div>
  );
}
