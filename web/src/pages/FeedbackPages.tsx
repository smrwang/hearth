import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Attachment,
  Feedback,
  FeedbackDetail,
  FeedbackStatus,
  FeedbackType,
  ListResponse,
  Project,
  ProjectDetail,
} from '../types';
import { api, ApiError, queryString } from '../lib/api';
import {
  cx,
  feedbackStatuses,
  feedbackStatusLabels,
  feedbackTypes,
  feedbackTypeLabels,
  formatDateTime,
  isStaffRole,
  relativeTime,
} from '../lib/format';
import { toast } from '../lib/toast';
import { useAuth } from '../context/AuthContext';
import { useInstance } from '../lib/useInstance';
import { AttachmentGallery } from '../components/AttachmentGallery';
import { AttachmentPicker } from '../components/AttachmentPicker';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { useConfirm } from '../components/ConfirmProvider';
import { FormField } from '../components/FormField';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { EmptyState, ErrorState, LoadingState } from '../components/States';

const FEEDBACK_PAGE_SIZE = 20;

function FeedbackCard({ feedback, onVote, voting }: { feedback: Feedback; onVote: (feedback: Feedback) => void; voting: boolean }) {
  const navigate = useNavigate();
  return (
    <article className="feedback-card">
      <div className="feedback-vote">
        <button
          type="button"
          className={cx('vote-button', feedback.voted && 'is-voted')}
          onClick={() => onVote(feedback)}
          disabled={voting}
          title={feedback.voted ? '取消投票' : '支持这条反馈'}
          aria-label={feedback.voted ? '取消投票' : '支持这条反馈'}
        >
          <Icon name="chevron-down" size={16} />
          <strong>{feedback.votes}</strong>
        </button>
      </div>
      <div className="feedback-card-main">
        <button
          type="button"
          className="feedback-title-button"
          onClick={() => navigate(`/feedback/${feedback.id}`)}
        >
          <h3>{feedback.title}</h3>
        </button>
        {feedback.body && <p className="feedback-snippet">{feedback.body}</p>}
        <div className="feedback-meta">
          <span className={cx('tag', `tag-feedback-${feedback.type}`)}>{feedbackTypeLabels[feedback.type] || feedback.type}</span>
          <span className={cx('tag', `status-${feedback.status}`)}>{feedbackStatusLabels[feedback.status] || feedback.status}</span>
          <span className="meta-person">
            <Avatar name={feedback.reporter.displayName || feedback.reporter.username} src={feedback.reporter.avatar} size={20} />
            {feedback.reporter.displayName || feedback.reporter.username}
          </span>
          <span className="meta-time">{relativeTime(feedback.createdAt)}</span>
          {feedback.taskId && <span className="meta-task"><Icon name="task" size={13} /> 已关联任务</span>}
        </div>
      </div>
      <button
        type="button"
        className="feedback-open-link"
        onClick={() => navigate(`/feedback/${feedback.id}`)}
        aria-label="查看反馈详情"
      >
        <Icon name="chevron-right" size={18} />
      </button>
    </article>
  );
}

interface CreateFeedbackModalProps {
  open: boolean;
  onClose: () => void;
}

function CreateFeedbackModal({ open, onClose }: CreateFeedbackModalProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: instance } = useInstance();
  const [type, setType] = useState<FeedbackType>('suggestion');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [templateValues, setTemplateValues] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) setError('');
    else {
      setType('suggestion');
      setTitle('');
      setBody('');
      setTemplateValues({});
      setAttachments([]);
    }
  }, [open]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!title.trim()) {
      setError('请填写反馈标题。');
      return;
    }
    if (!body.trim()) {
      setError('请描述你遇到的问题或建议。');
      return;
    }
    setSubmitting(true);
    try {
      const templateLines = (instance?.feedbackTemplate || [])
        .map((label) => `${label}: ${(templateValues[label] || '').trim()}`)
        .filter((line) => !line.endsWith(': '));
      const composedBody = [templateLines.join('\n'), body.trim()].filter(Boolean).join('\n\n');
      const created = await api.post<Feedback>('/feedback', {
        type,
        title: title.trim(),
        body: composedBody,
        attachmentIds: attachments.map((item) => item.id),
      });
      void queryClient.invalidateQueries({ queryKey: ['feedback'] });
      toast('反馈已提交', 'success');
      onClose();
      navigate(`/feedback/${created.id}`);
    } catch (submitError) {
      setError(submitError instanceof ApiError ? submitError.message : '提交失败，请稍后重试。');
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
      title="新建反馈"
      size="md"
      footer={
        <>
          <Button variant="ghost" disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="feedback-create-form" loading={submitting} disabled={uploading}>
            提交反馈
          </Button>
        </>
      }
    >
      <form id="feedback-create-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <FormField label="反馈类型" htmlFor="feedback-type" required>
          <select
            id="feedback-type"
            className="select"
            value={type}
            onChange={(event) => setType(event.target.value as FeedbackType)}
            disabled={submitting}
          >
            {feedbackTypes.map((item) => (
              <option value={item} key={item}>
                {feedbackTypeLabels[item]}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="标题" htmlFor="feedback-title" required>
          <input
            id="feedback-title"
            className="input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={160}
            placeholder="用一句话概括问题或建议"
            autoFocus
            disabled={submitting}
          />
        </FormField>
        {(instance?.feedbackTemplate || []).map((label, index) => (
          <FormField key={label} label={label} htmlFor={`feedback-template-${index}`}>
            <input
              id={`feedback-template-${index}`}
              className="input"
              value={templateValues[label] || ''}
              onChange={(event) => setTemplateValues((current) => ({ ...current, [label]: event.target.value }))}
              maxLength={200}
              disabled={submitting}
            />
          </FormField>
        ))}
        <FormField label="详细描述" htmlFor="feedback-body" required hint="可以描述复现步骤、期望结果，或你对产品的建议。">
          <textarea
            id="feedback-body"
            className="textarea"
            rows={6}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            maxLength={10000}
            placeholder="请尽量详细描述…"
            disabled={submitting}
          />
        </FormField>
        <FormField label="附件（可选）">
          <AttachmentPicker
            attachments={attachments}
            onChange={setAttachments}
            onUploadingChange={setUploading}
            disabled={submitting}
            compact
            hint="支持图片和常见文件，单个不超过 50MB"
          />
        </FormField>
      </form>
    </Modal>
  );
}

export function FeedbackListPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const [createOpen, setCreateOpen] = useState(false);
  const [status, setStatus] = useState<FeedbackStatus | ''>('');
  const [type, setType] = useState<FeedbackType | ''>('');
  const [mine, setMine] = useState(false);
  const [search, setSearch] = useState('');
  const [votingId, setVotingId] = useState<number | null>(null);

  const fParam = searchParams.get('f');
  useEffect(() => {
    if (fParam && /^\d+$/.test(fParam)) {
      navigate(`/feedback/${fParam}`, { replace: true });
    }
  }, [fParam, navigate]);

  const feedbackQuery = useInfiniteQuery({
    queryKey: ['feedback', 'list', status, type, mine ? 1 : 0],
    queryFn: ({ pageParam }) =>
      api.get<ListResponse<Feedback>>(
        `/feedback${queryString({
          status: status || undefined,
          type: type || undefined,
          mine: mine ? 1 : undefined,
          limit: FEEDBACK_PAGE_SIZE,
          offset: pageParam,
        })}`,
        { silent: true },
      ),
    initialPageParam: 0,
    getNextPageParam: (lastPage, pages) => {
      if (lastPage.items.length < FEEDBACK_PAGE_SIZE) return undefined;
      if (lastPage.total !== undefined) {
        const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
        if (loaded >= lastPage.total) return undefined;
      }
      return pages.reduce((sum, page) => sum + page.items.length, 0);
    },
    staleTime: 5 * 1000,
  });

  const items = useMemo(
    () => (feedbackQuery.data?.pages || []).flatMap((page) => page.items || []),
    [feedbackQuery.data],
  );
  const filteredItems = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((item) => `${item.title}\n${item.body}`.toLowerCase().includes(needle));
  }, [items, search]);

  async function vote(feedback: Feedback) {
    setVotingId(feedback.id);
    try {
      await api.post<{ votes: number; voted: boolean }>(`/feedback/${feedback.id}/vote`);
      void queryClient.invalidateQueries({ queryKey: ['feedback', 'list'] });
    } catch {
      /* API 层已经提示错误。 */
    } finally {
      setVotingId(null);
    }
  }

  return (
    <div className="page feedback-page">
      <div className="page-heading">
        <div>
          <h1>社区反馈</h1>
          <p>用于需要跟踪处理的 bug、建议与提问：投票、状态流转，并可转为项目任务。开放式讨论请前往「论坛」。</p>
        </div>
        <Button variant="primary" icon={<Icon name="plus" size={16} />} onClick={() => setCreateOpen(true)}>
          新建反馈
        </Button>
      </div>

      <div className="page-toolbar feedback-toolbar">
        <div className="toolbar-group feedback-search-group">
          <Icon name="search" size={15} />
          <input
            className="input"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索反馈标题或正文"
            aria-label="搜索反馈"
          />
        </div>
        <div className="toolbar-group feedback-filter-group">
          <select
            className="select select-compact"
            value={status}
            onChange={(event) => setStatus(event.target.value as FeedbackStatus | '')}
            aria-label="按状态筛选"
          >
            <option value="">全部状态</option>
            {feedbackStatuses.map((item) => (
              <option value={item} key={item}>
                {feedbackStatusLabels[item]}
              </option>
            ))}
          </select>
          <select
            className="select select-compact"
            value={type}
            onChange={(event) => setType(event.target.value as FeedbackType | '')}
            aria-label="按类型筛选"
          >
            <option value="">全部类型</option>
            {feedbackTypes.map((item) => (
              <option value={item} key={item}>
                {feedbackTypeLabels[item]}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={cx('filter-chip', mine && 'is-active')}
            onClick={() => setMine((value) => !value)}
            aria-pressed={mine}
          >
            只看我提交的
          </button>
        </div>
      </div>

      <section className="panel feedback-panel">
        {feedbackQuery.isLoading ? (
          <LoadingState label="正在加载反馈…" />
        ) : feedbackQuery.isError ? (
          <ErrorState error={feedbackQuery.error} onRetry={() => void feedbackQuery.refetch()} />
        ) : filteredItems.length === 0 ? (
          <EmptyState
            icon="feedback"
            title="暂时没有符合条件的反馈"
            description="换一个筛选条件或搜索词，或提交新的反馈。"
            action={
              <Button variant="primary" size="sm" icon={<Icon name="plus" size={15} />} onClick={() => setCreateOpen(true)}>
                新建反馈
              </Button>
            }
          />
        ) : (
          <>
            <div className="feedback-list">
              {filteredItems.map((feedback) => (
                <FeedbackCard
                  feedback={feedback}
                  key={feedback.id}
                  voting={votingId === feedback.id}
                  onVote={(item) => void vote(item)}
                />
              ))}
            </div>
            {feedbackQuery.hasNextPage && (
              <div className="load-more-wrap">
                <Button
                  variant="ghost"
                  size="sm"
                  loading={feedbackQuery.isFetchingNextPage}
                  onClick={() => void feedbackQuery.fetchNextPage()}
                >
                  {feedbackQuery.isFetchingNextPage ? '正在加载…' : '加载更多反馈'}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      <CreateFeedbackModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}

export function FeedbackDetailPage() {
  const { id } = useParams();
  const feedbackId = Number(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isStaff = isStaffRole(user?.role);
  const confirm = useConfirm();
  const [comment, setComment] = useState('');
  const [commenting, setCommenting] = useState(false);
  const [voting, setVoting] = useState(false);
  const [statusSaving, setStatusSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [converting, setConverting] = useState(false);
  const [convertError, setConvertError] = useState('');
  const [commentError, setCommentError] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [watchSaving, setWatchSaving] = useState(false);

  const validId = Number.isFinite(feedbackId) && feedbackId > 0;

  const detailQuery = useQuery<FeedbackDetail>({
    queryKey: ['feedback', 'detail', feedbackId],
    queryFn: () => api.get<FeedbackDetail>(`/feedback/${feedbackId}`, { silent: true }),
    enabled: validId,
    staleTime: 5 * 1000,
  });

  const projectsQuery = useQuery<ListResponse<Project>>({
    queryKey: ['projects'],
    queryFn: () => api.get<ListResponse<Project>>('/projects', { silent: true }),
    enabled: validId && isStaff,
    staleTime: 30 * 1000,
  });

  const convertProjectQuery = useQuery<ProjectDetail>({
    queryKey: ['project', Number(projectId)],
    queryFn: () => api.get<ProjectDetail>(`/projects/${projectId}`, { silent: true }),
    enabled: convertOpen && Boolean(projectId) && isStaff,
    staleTime: 10 * 1000,
  });

  if (!validId) {
    return (
      <div className="page">
        <ErrorState message="反馈编号无效。" />
        <Button variant="secondary" onClick={() => navigate('/feedback')}>
          返回反馈列表
        </Button>
      </div>
    );
  }

  const detail = detailQuery.data;
  const feedback = detail?.feedback;
  const isAdmin = user?.role === 'admin';

  async function handleVote() {
    if (!feedback) return;
    setVoting(true);
    try {
      const result = await api.post<{ votes: number; voted: boolean }>(`/feedback/${feedback.id}/vote`);
      queryClient.setQueryData<FeedbackDetail>(['feedback', 'detail', feedback.id], (old) =>
        old ? { ...old, feedback: { ...old.feedback, votes: result.votes, voted: result.voted } } : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['feedback', 'list'] });
    } catch {
      /* API 层已经提示错误。 */
    } finally {
      setVoting(false);
    }
  }

  async function handleStatusChange(next: FeedbackStatus) {
    if (!feedback || next === feedback.status) return;
    setStatusSaving(true);
    try {
      await api.patch<Feedback>(`/feedback/${feedback.id}`, { status: next });
      void queryClient.invalidateQueries({ queryKey: ['feedback'] });
      toast('反馈状态已更新', 'success');
    } catch {
      /* API 层已经提示错误。 */
    } finally {
      setStatusSaving(false);
    }
  }

  async function handleEditSubmit(event: FormEvent) {
    event.preventDefault();
    if (!feedback) return;
    if (!editTitle.trim() || !editBody.trim()) {
      setEditError('请填写标题和正文。');
      return;
    }
    setEditSaving(true);
    setEditError('');
    try {
      await api.patch(`/feedback/${feedback.id}`, { title: editTitle.trim(), body: editBody });
      setEditOpen(false);
      toast('反馈已更新', 'success');
      void queryClient.invalidateQueries({ queryKey: ['feedback'] });
    } catch (editFailure) {
      setEditError(editFailure instanceof ApiError ? editFailure.message : '保存失败，请稍后重试。');
    } finally {
      setEditSaving(false);
    }
  }

  async function toggleWatch() {
    if (!feedback) return;
    setWatchSaving(true);
    try {
      if (feedback.watching) {
        await api.delete(`/feedback/${feedback.id}/watch`);
        toast('已取消进展订阅', 'success');
      } else {
        await api.post(`/feedback/${feedback.id}/watch`);
        toast('已订阅进展', 'success');
      }
      void queryClient.invalidateQueries({ queryKey: ['feedback', 'detail', feedback.id] });
    } catch {
      /* API 层已经提示错误。 */
    } finally {
      setWatchSaving(false);
    }
  }

  async function handleDeleteFeedback() {
    if (!feedback) return;
    const confirmed = await confirm({
      title: '删除反馈',
      message: `确认删除反馈「${feedback.title}」？删除后不再出现在列表中，关联任务会保留。`,
      confirmText: '删除',
      danger: true,
    });
    if (!confirmed) return;
    setDeleting(true);
    try {
      await api.delete(`/feedback/${feedback.id}`);
      toast('反馈已删除', 'success');
      void queryClient.invalidateQueries({ queryKey: ['feedback'] });
      navigate('/feedback');
    } catch {
      /* API 层已经提示错误。 */
    } finally {
      setDeleting(false);
    }
  }

  async function handleComment(event: FormEvent) {
    event.preventDefault();
    if (!feedback) return;
    if (!comment.trim()) {
      setCommentError('请输入评论内容。');
      return;
    }
    setCommenting(true);
    setCommentError('');
    try {
      await api.post(`/feedback/${feedback.id}/comments`, { body: comment.trim() });
      setComment('');
      void queryClient.invalidateQueries({ queryKey: ['feedback', 'detail', feedback.id] });
    } catch (commentSubmitError) {
      setCommentError(commentSubmitError instanceof ApiError ? commentSubmitError.message : '评论发送失败，请稍后重试。');
    } finally {
      setCommenting(false);
    }
  }

  function openConvert() {
    setConvertError('');
    setTaskTitle(feedback ? `[反馈] ${feedback.title}` : '');
    const projects = projectsQuery.data?.items || [];
    setProjectId(projects.length > 0 ? String(projects[0].id) : '');
    setAssigneeId('');
    setConvertOpen(true);
  }

  async function handleConvert(event: FormEvent) {
    event.preventDefault();
    if (!feedback) return;
    if (!projectId) {
      setConvertError('请选择要关联的项目。');
      return;
    }
    const confirmed = await confirm({
      title: '转为项目任务',
      message: '将在这条反馈所属项目中创建一个任务，并把反馈状态改为“已确认”。',
      confirmText: '创建任务',
    });
    if (!confirmed) return;
    setConverting(true);
    setConvertError('');
    try {
      await api.post(`/feedback/${feedback.id}/convert`, {
        projectId: Number(projectId),
        title: taskTitle.trim() || undefined,
        assigneeId: assigneeId ? Number(assigneeId) : undefined,
      });
      toast('已转为项目任务', 'success');
      setConvertOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['feedback'] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['project'] });
    } catch (convertSubmitError) {
      setConvertError(convertSubmitError instanceof ApiError ? convertSubmitError.message : '转换失败，请稍后重试。');
    } finally {
      setConverting(false);
    }
  }

  return (
    <div className="page feedback-detail-page">
      <button type="button" className="back-link" onClick={() => navigate('/feedback')}>
        <Icon name="arrow-left" size={16} />
        返回社区反馈
      </button>

      {detailQuery.isLoading ? (
        <LoadingState label="正在加载反馈…" />
      ) : detailQuery.isError || !feedback ? (
        <ErrorState error={detailQuery.error} onRetry={() => void detailQuery.refetch()} />
      ) : (
        <>
          <article className="panel feedback-detail-card">
            <header className="feedback-detail-header">
              <div className="feedback-detail-tags">
                <span className={cx('tag', `tag-feedback-${feedback.type}`)}>{feedbackTypeLabels[feedback.type] || feedback.type}</span>
                <span className={cx('tag', `status-${feedback.status}`)}>{feedbackStatusLabels[feedback.status] || feedback.status}</span>
                {feedback.taskId && <span className="tag tag-brand">任务 #{feedback.taskId}</span>}
              </div>
              <h1>{feedback.title}</h1>
              <div className="feedback-detail-meta">
                <span className="meta-person">
                  <Avatar name={feedback.reporter.displayName || feedback.reporter.username} src={feedback.reporter.avatar} size={24} />
                  {feedback.reporter.displayName || feedback.reporter.username}
                </span>
                <span>提交于 {formatDateTime(feedback.createdAt)}</span>
              </div>
            </header>

            {feedback.body && <p className="feedback-detail-body">{feedback.body}</p>}
            <AttachmentGallery attachments={feedback.attachments} />

            <footer className="feedback-detail-footer">
              <Button
                variant={feedback.voted ? 'soft' : 'secondary'}
                icon={<Icon name="chevron-down" size={16} />}
                loading={voting}
                onClick={() => void handleVote()}
              >
                {feedback.voted ? '已支持' : '支持一下'} · {feedback.votes}
              </Button>
              <div className="feedback-detail-actions">
                {isAdmin && (
                  <label className="inline-select">
                    <span>状态</span>
                    <select
                      className="select select-compact"
                      value={feedback.status}
                      disabled={statusSaving}
                      onChange={(event) => void handleStatusChange(event.target.value as FeedbackStatus)}
                    >
                      {feedbackStatuses.map((item) => (
                        <option value={item} key={item}>
                          {feedbackStatusLabels[item]}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {!feedback.taskId && isStaff && (
                  <Button
                    variant="secondary"
                    icon={<Icon name="task" size={15} />}
                    onClick={openConvert}
                  >
                    转为任务
                  </Button>
                )}
                {feedback.canEdit && (
                  <Button
                    variant="secondary"
                    icon={<Icon name="edit" size={15} />}
                    onClick={() => {
                      setEditTitle(feedback.title);
                      setEditBody(feedback.body);
                      setEditError('');
                      setEditOpen(true);
                    }}
                  >
                    编辑反馈
                  </Button>
                )}
                <Button
                  variant="ghost"
                  loading={watchSaving}
                  onClick={() => void toggleWatch()}
                >
                  {feedback.watching ? '已订阅进展' : '订阅进展'}
                </Button>
                {feedback.canDelete && (
                  <Button
                    variant="ghost"
                    className="text-danger"
                    loading={deleting}
                    icon={<Icon name="trash" size={15} />}
                    onClick={() => void handleDeleteFeedback()}
                  >
                    删除反馈
                  </Button>
                )}
              </div>
            </footer>
          </article>

          <section className="panel feedback-comments">
            <div className="section-heading">
              <h2>讨论 <span className="count-chip">{detail?.comments.length || 0}</span></h2>
            </div>
            {detail?.comments.length === 0 ? (
              <p className="muted-text">还没有评论，来说两句吧。</p>
            ) : (
              <ul className="comment-list">
                {detail?.comments.map((item) => (
                  <li className="comment-item" key={item.id}>
                    <Avatar name={item.author.displayName || item.author.username} src={item.author.avatar} size={34} />
                    <div className="comment-copy">
                      <div className="comment-head">
                        <strong>{item.author.displayName || item.author.username}</strong>
                        <time>{formatDateTime(item.createdAt)}</time>
                      </div>
                      <p>{item.body}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <form className="comment-form" onSubmit={handleComment}>
              {commentError && (
                <div className="form-error-banner" role="alert">
                  <Icon name="alert" size={17} />
                  <span>{commentError}</span>
                </div>
              )}
              <textarea
                className="textarea"
                rows={3}
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                placeholder="补充信息或参与讨论…"
                maxLength={5000}
                disabled={commenting}
              />
              <div className="comment-form-footer">
                <span className="muted-text">评论对所有已登录成员可见</span>
                <Button variant="primary" type="submit" loading={commenting} disabled={!comment.trim()}>
                  发表评论
                </Button>
              </div>
            </form>
          </section>
        </>
      )}

      <Modal
        open={convertOpen}
        onClose={() => {
          if (!converting) setConvertOpen(false);
        }}
        title="转为项目任务"
        size="sm"
        footer={
          <>
            <Button variant="ghost" disabled={converting} onClick={() => setConvertOpen(false)}>
              取消
            </Button>
            <Button variant="primary" type="submit" form="feedback-convert-form" loading={converting}>
              创建任务
            </Button>
          </>
        }
      >
        <form id="feedback-convert-form" className="form-stack" onSubmit={handleConvert} noValidate>
          {convertError && (
            <div className="form-error-banner" role="alert">
              <Icon name="alert" size={17} />
              <span>{convertError}</span>
            </div>
          )}
          {projectsQuery.isLoading ? (
            <LoadingState compact label="正在加载项目…" />
          ) : (projectsQuery.data?.items || []).length === 0 ? (
            <p className="form-note">你还没有加入任何项目。加入项目后，即可把反馈转为任务。</p>
          ) : (
            <FormField label="关联项目" htmlFor="feedback-convert-project" required>
              <select
                id="feedback-convert-project"
                className="select"
                value={projectId}
                onChange={(event) => {
                  setProjectId(event.target.value);
                  setAssigneeId('');
                }}
                disabled={converting}
              >
                {(projectsQuery.data?.items || []).map((project) => (
                  <option value={project.id} key={project.id}>
                    {project.key} · {project.name}
                  </option>
                ))}
              </select>
            </FormField>
          )}
          <FormField label="任务标题" htmlFor="feedback-convert-title" hint="留空时使用「[反馈] 原标题」。">
            <input
              id="feedback-convert-title"
              className="input"
              value={taskTitle}
              onChange={(event) => setTaskTitle(event.target.value)}
              maxLength={200}
              disabled={converting}
            />
          </FormField>
          <FormField
            label="负责人（可选）"
            htmlFor="feedback-convert-assignee"
            hint="只能指派给该项目的有效成员；指派后对方会收到通知。"
          >
            <select
              id="feedback-convert-assignee"
              className="select"
              value={assigneeId}
              onChange={(event) => setAssigneeId(event.target.value)}
              disabled={converting || !projectId}
            >
              <option value="">暂不分配</option>
              {(convertProjectQuery.data?.members || []).map((member) => (
                <option key={member.user.id} value={member.user.id}>
                  {member.user.displayName || member.user.username} (@{member.user.username})
                </option>
              ))}
            </select>
            {convertProjectQuery.isLoading && projectId && (
              <p className="field-hint">正在加载项目成员…</p>
            )}
          </FormField>
        </form>
      </Modal>

      <Modal
        open={editOpen}
        onClose={() => {
          if (!editSaving) setEditOpen(false);
        }}
        title="编辑反馈"
        size="md"
        footer={
          <>
            <Button variant="ghost" disabled={editSaving} onClick={() => setEditOpen(false)}>
              取消
            </Button>
            <Button variant="primary" type="submit" form="feedback-edit-form" loading={editSaving}>
              保存修改
            </Button>
          </>
        }
      >
        <form id="feedback-edit-form" className="form-stack" onSubmit={handleEditSubmit} noValidate>
          {editError && (
            <div className="form-error-banner" role="alert">
              <Icon name="alert" size={17} />
              <span>{editError}</span>
            </div>
          )}
          <FormField label="标题" htmlFor="feedback-edit-title" required>
            <input id="feedback-edit-title" className="input" value={editTitle} onChange={(event) => setEditTitle(event.target.value)} maxLength={200} disabled={editSaving} />
          </FormField>
          <FormField label="正文" htmlFor="feedback-edit-body" required>
            <textarea id="feedback-edit-body" className="textarea" rows={8} value={editBody} onChange={(event) => setEditBody(event.target.value)} maxLength={20000} disabled={editSaving} />
          </FormField>
          <p className="form-note">提交后 24 小时内可编辑，只有提交人本人可以修改内容。</p>
        </form>
      </Modal>
    </div>
  );
}
