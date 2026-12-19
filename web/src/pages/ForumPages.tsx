import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ForumCategory,
  ForumPost,
  ForumThread,
  ListResponse,
  ThreadDetail,
} from '../types';
import { api, ApiError, queryString } from '../lib/api';
import {
  cx,
  formatDateTime,
  forumCategories,
  forumCategoryLabels,
  relativeTime,
} from '../lib/format';
import { toast } from '../lib/toast';
import { useAuth } from '../context/AuthContext';
import { useConfirm } from '../components/ConfirmProvider';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { FormField } from '../components/FormField';
import { Icon } from '../components/Icon';
import { MessageText } from '../components/MessageText';
import { Modal } from '../components/Modal';
import { EmptyState, ErrorState, LoadingState } from '../components/States';

const THREAD_PAGE_SIZE = 20;

function ThreadCard({ thread }: { thread: ForumThread }) {
  const navigate = useNavigate();
  return (
    <article className="forum-card">
      <button type="button" className="forum-card-main" onClick={() => navigate(`/forum/${thread.id}`)}>
        <div className="forum-card-title-row">
          <h3>{thread.title}</h3>
          {thread.pinned && (
            <span className="forum-flag is-pinned">
              <Icon name="pin" size={12} />
              置顶
            </span>
          )}
          {thread.locked && (
            <span className="forum-flag">
              <Icon name="lock" size={12} />
              已锁定
            </span>
          )}
        </div>
        {thread.snippet && <p className="forum-snippet">{thread.snippet}</p>}
        <div className="forum-card-meta">
          <span className={cx('tag', 'tag-forum')}>{forumCategoryLabels[thread.category] || thread.category}</span>
          <span className="meta-person">
            <Avatar name={thread.author.displayName || thread.author.username} src={thread.author.avatar} size={20} />
            {thread.author.displayName || thread.author.username}
          </span>
          <span>{thread.replies} 条回复</span>
          <span>发布于 {relativeTime(thread.createdAt)}</span>
          {thread.lastReplyAt && <span>最后回复 {relativeTime(thread.lastReplyAt)}</span>}
        </div>
      </button>
      <button
        type="button"
        className="feedback-open-link"
        onClick={() => navigate(`/forum/${thread.id}`)}
        aria-label="打开帖子"
      >
        <Icon name="chevron-right" size={18} />
      </button>
    </article>
  );
}

interface CreateThreadModalProps {
  open: boolean;
  onClose: () => void;
}

function CreateThreadModal({ open, onClose }: CreateThreadModalProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ForumCategory>('general');
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!title.trim()) {
      setError('请填写帖子标题。');
      return;
    }
    if (!body.trim()) {
      setError('请填写帖子正文。');
      return;
    }
    setSubmitting(true);
    try {
      const thread = await api.post<ForumThread>('/forum/threads', {
        title: title.trim(),
        category,
        body: body.trim(),
      });
      void queryClient.invalidateQueries({ queryKey: ['forum'] });
      onClose();
      setTitle('');
      setBody('');
      setCategory('general');
      navigate(`/forum/${thread.id}`);
    } catch (submitError) {
      setError(submitError instanceof ApiError ? submitError.message : '发帖失败，请稍后重试。');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title="发布新帖"
      size="md"
      footer={
        <>
          <Button variant="ghost" disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="forum-create-form" loading={submitting}>
            发布帖子
          </Button>
        </>
      }
    >
      <form id="forum-create-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <FormField label="标题" htmlFor="forum-thread-title" required>
          <input
            id="forum-thread-title"
            className="input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={160}
            placeholder="用一句话说清楚你想讨论什么"
            autoFocus
            disabled={submitting}
          />
        </FormField>
        <FormField label="分类" htmlFor="forum-thread-category" required>
          <select
            id="forum-thread-category"
            className="select"
            value={category}
            onChange={(event) => setCategory(event.target.value as ForumCategory)}
            disabled={submitting}
          >
            {forumCategories.map((item) => (
              <option value={item} key={item}>
                {forumCategoryLabels[item]}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="正文" htmlFor="forum-thread-body" required>
          <textarea
            id="forum-thread-body"
            className="textarea"
            rows={7}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder="分享你的想法、问题或成果…"
            disabled={submitting}
          />
        </FormField>
      </form>
    </Modal>
  );
}

export function ForumListPage() {
  const [category, setCategory] = useState<ForumCategory | ''>('');
  const [createOpen, setCreateOpen] = useState(false);

  const threadsQuery = useInfiniteQuery({
    queryKey: ['forum', 'threads', category],
    queryFn: ({ pageParam }) =>
      api.get<ListResponse<ForumThread>>(
        `/forum/threads${queryString({
          category: category || undefined,
          limit: THREAD_PAGE_SIZE,
          offset: pageParam,
        })}`,
        { silent: true },
      ),
    initialPageParam: 0,
    getNextPageParam: (lastPage, pages) => {
      if (lastPage.items.length < THREAD_PAGE_SIZE) return undefined;
      if (lastPage.total !== undefined) {
        const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
        if (loaded >= lastPage.total) return undefined;
      }
      return pages.reduce((sum, page) => sum + page.items.length, 0);
    },
    staleTime: 10 * 1000,
  });

  const threads = useMemo(
    () => (threadsQuery.data?.pages || []).flatMap((page) => page.items || []),
    [threadsQuery.data],
  );

  return (
    <div className="page forum-page">
      <div className="page-heading">
        <div>
          <h1>论坛</h1>
          <p>用于开放式讨论、经验分享与问答；需要被跟踪和分配处理的问题请提交「社区反馈」。</p>
        </div>
        <Button variant="primary" icon={<Icon name="plus" size={16} />} onClick={() => setCreateOpen(true)}>
          发布新帖
        </Button>
      </div>

      <div className="page-toolbar">
        <div className="toolbar-group">
          <button
            type="button"
            className={cx('filter-chip', category === '' && 'is-active')}
            onClick={() => setCategory('')}
          >
            全部
          </button>
          {forumCategories.map((item) => (
            <button
              type="button"
              key={item}
              className={cx('filter-chip', category === item && 'is-active')}
              onClick={() => setCategory(item)}
            >
              {forumCategoryLabels[item]}
            </button>
          ))}
        </div>
      </div>

      <section className="panel forum-panel">
        {threadsQuery.isLoading ? (
          <LoadingState label="正在加载帖子…" />
        ) : threadsQuery.isError ? (
          <ErrorState error={threadsQuery.error} onRetry={() => void threadsQuery.refetch()} />
        ) : threads.length === 0 ? (
          <EmptyState
            icon="forum"
            title="这个分类下还没有帖子"
            description="成为第一个发起讨论的人。"
            action={
              <Button variant="primary" size="sm" icon={<Icon name="plus" size={15} />} onClick={() => setCreateOpen(true)}>
                发布新帖
              </Button>
            }
          />
        ) : (
          <>
            <div className="forum-list">
              {threads.map((thread) => (
                <ThreadCard thread={thread} key={thread.id} />
              ))}
            </div>
            {threadsQuery.hasNextPage && (
              <div className="load-more-wrap">
                <Button
                  variant="ghost"
                  size="sm"
                  loading={threadsQuery.isFetchingNextPage}
                  onClick={() => void threadsQuery.fetchNextPage()}
                >
                  {threadsQuery.isFetchingNextPage ? '正在加载…' : '加载更多帖子'}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      <CreateThreadModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}

export function ForumThreadPage() {
  const { id } = useParams();
  const threadId = Number(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const confirm = useConfirm();
  const [reply, setReply] = useState('');
  const [replyError, setReplyError] = useState('');
  const [replying, setReplying] = useState(false);
  const [adminAction, setAdminAction] = useState(false);
  const [deletingThread, setDeletingThread] = useState(false);
  const [deletingPostId, setDeletingPostId] = useState<number | null>(null);
  const validId = Number.isFinite(threadId) && threadId > 0;

  const threadQuery = useQuery<ThreadDetail>({
    queryKey: ['forum', 'thread', threadId],
    queryFn: () => api.get<ThreadDetail>(`/forum/threads/${threadId}`, { silent: true }),
    enabled: validId,
    staleTime: 5 * 1000,
  });

  const detail = threadQuery.data;
  const thread = detail?.thread;
  const isAdmin = user?.role === 'admin';

  async function handleReply(event: FormEvent) {
    event.preventDefault();
    if (!thread) return;
    if (!reply.trim()) {
      setReplyError('请输入回复内容。');
      return;
    }
    setReplying(true);
    setReplyError('');
    try {
      await api.post<ForumPost>(`/forum/threads/${thread.id}/posts`, { body: reply.trim() });
      setReply('');
      void queryClient.invalidateQueries({ queryKey: ['forum', 'thread', thread.id] });
      void queryClient.invalidateQueries({ queryKey: ['forum', 'threads'] });
    } catch (replySubmitError) {
      setReplyError(replySubmitError instanceof ApiError ? replySubmitError.message : '回复失败，请稍后重试。');
    } finally {
      setReplying(false);
    }
  }

  async function handleDeleteThread() {
    if (!thread) return;
    const confirmed = await confirm({
      title: '删除帖子',
      message: `确认删除帖子「${thread.title}」？删除后不再显示在论坛列表中。`,
      confirmText: '删除',
      danger: true,
    });
    if (!confirmed) return;
    setDeletingThread(true);
    try {
      await api.delete(`/forum/threads/${thread.id}`);
      toast('帖子已删除', 'success');
      void queryClient.invalidateQueries({ queryKey: ['forum'] });
      navigate('/forum');
    } catch {
      /* API 层已经提示错误。 */
    } finally {
      setDeletingThread(false);
    }
  }

  async function handleDeletePost(post: ForumPost) {
    if (!thread) return;
    const confirmed = await confirm({
      title: '删除回复',
      message: '确认删除这条回复？删除后不再显示在帖子中。',
      confirmText: '删除',
      danger: true,
    });
    if (!confirmed) return;
    setDeletingPostId(post.id);
    try {
      await api.delete(`/forum/posts/${post.id}`);
      toast('回复已删除', 'success');
      void queryClient.invalidateQueries({ queryKey: ['forum', 'thread', thread.id] });
      void queryClient.invalidateQueries({ queryKey: ['forum', 'threads'] });
    } catch {
      /* API 层已经提示错误。 */
    } finally {
      setDeletingPostId(null);
    }
  }

  async function toggleAdmin(field: 'pinned' | 'locked') {
    if (!thread) return;
    setAdminAction(true);
    try {
      await api.patch<ForumThread>(`/admin/forum/threads/${thread.id}`, {
        [field]: !thread[field],
      });
      toast(field === 'pinned' ? (thread.pinned ? '已取消置顶' : '帖子已置顶') : thread.locked ? '帖子已解锁' : '帖子已锁定', 'success');
      void queryClient.invalidateQueries({ queryKey: ['forum'] });
    } catch {
      /* API 层已经提示错误。 */
    } finally {
      setAdminAction(false);
    }
  }

  return (
    <div className="page forum-thread-page">
      <button type="button" className="back-link" onClick={() => navigate('/forum')}>
        <Icon name="arrow-left" size={16} />
        返回论坛
      </button>

      {!validId ? (
        <ErrorState message="帖子编号无效。" />
      ) : threadQuery.isLoading ? (
        <LoadingState label="正在加载帖子…" />
      ) : threadQuery.isError || !thread ? (
        <ErrorState error={threadQuery.error} onRetry={() => void threadQuery.refetch()} />
      ) : (
        <>
          <article className="panel forum-thread-card">
            <header className="forum-thread-header">
              <div className="forum-thread-title-row">
                <h1>{thread.title}</h1>
                {thread.pinned && (
                  <span className="forum-flag is-pinned">
                    <Icon name="pin" size={12} />
                    置顶
                  </span>
                )}
                {thread.locked && (
                  <span className="forum-flag">
                    <Icon name="lock" size={12} />
                    已锁定
                  </span>
                )}
              </div>
              <div className="forum-thread-meta">
                <span className={cx('tag', 'tag-forum')}>{forumCategoryLabels[thread.category] || thread.category}</span>
                <span className="meta-person">
                  <Avatar name={thread.author.displayName || thread.author.username} src={thread.author.avatar} size={24} />
                  {thread.author.displayName || thread.author.username}
                </span>
                <span>{formatDateTime(thread.createdAt)}</span>
              </div>
              {(isAdmin || user?.id === thread.author.id) && (
                <div className="forum-admin-actions">
                  {isAdmin && (
                    <>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={adminAction}
                        icon={<Icon name="pin" size={14} />}
                        onClick={() => void toggleAdmin('pinned')}
                      >
                        {thread.pinned ? '取消置顶' : '置顶帖子'}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={adminAction}
                        icon={<Icon name="lock" size={14} />}
                        onClick={() => void toggleAdmin('locked')}
                      >
                        {thread.locked ? '解锁帖子' : '锁定帖子'}
                      </Button>
                    </>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-danger"
                    loading={deletingThread}
                    icon={<Icon name="trash" size={14} />}
                    onClick={() => void handleDeleteThread()}
                  >
                    删除帖子
                  </Button>
                </div>
              )}
            </header>
          </article>

          <section className="post-list">
            {(detail?.posts || []).map((post, index) => (
              <article className="panel forum-post" key={post.id}>
                <header className="forum-post-header">
                  <Avatar name={post.author.displayName || post.author.username} src={post.author.avatar} size={34} />
                  <div>
                    <strong>{post.author.displayName || post.author.username}</strong>
                    <span>
                      {index === 0 ? '楼主' : `#${index}`} · {formatDateTime(post.createdAt)}
                    </span>
                  </div>
                  {(isAdmin || user?.id === post.author.id) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-danger forum-post-delete"
                      loading={deletingPostId === post.id}
                      icon={<Icon name="trash" size={14} />}
                      onClick={() => void handleDeletePost(post)}
                    >
                      删除
                    </Button>
                  )}
                </header>
                <div className="forum-post-body">
                  <MessageText content={post.body} contentType="text" idPrefix={`forum-post-${post.id}`} />
                </div>
              </article>
            ))}
          </section>

          {thread.locked ? (
            <div className="panel locked-notice">
              <Icon name="lock" size={17} />
              该帖子已锁定，暂时不能回复。
            </div>
          ) : (
            <form className="panel reply-form" onSubmit={handleReply}>
              <div className="section-heading">
                <h2>参与讨论</h2>
              </div>
              {replyError && (
                <div className="form-error-banner" role="alert">
                  <Icon name="alert" size={17} />
                  <span>{replyError}</span>
                </div>
              )}
              <textarea
                className="textarea"
                rows={4}
                value={reply}
                onChange={(event) => setReply(event.target.value)}
                placeholder="写下你的回复…"
                disabled={replying}
              />
              <div className="reply-form-footer">
                <span className="muted-text">请保持友善与建设性</span>
                <Button variant="primary" type="submit" loading={replying} disabled={!reply.trim()}>
                  发表回复
                </Button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}
