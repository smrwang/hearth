import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Group,
  ListResponse,
  Project,
  ProjectDependencies,
  ProjectDetail,
  ProjectGroupLink,
  ProjectMember,
  ProjectRole,
  Task,
  TaskPriority,
  TaskType,
} from '../types';
import { api, ApiError } from '../lib/api';
import {
  cx,
  dateInputToRfc3339,
  formatDueDate,
  isOverdue,
  priorityLabels,
  priorityList,
  projectRoleLabels,
  statusLabel,
  taskTypeLabels,
  taskTypeList,
  toDateInputValue,
} from '../lib/format';
import { toast } from '../lib/toast';
import { useAuth } from '../context/AuthContext';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { useConfirm } from '../components/ConfirmProvider';
import { FormField, Segmented, Switch } from '../components/FormField';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { UserSearch } from '../components/UserSearch';
import { ProjectDocsView, ProjectTaskFlowView, ProjectTaskListView } from './ProjectExtras';

interface CreateProjectModalProps {
  open: boolean;
  onClose: () => void;
}

function CreateProjectModal({ open, onClose }: CreateProjectModalProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) setError('');
    else {
      setName('');
      setKey('');
      setDescription('');
    }
  }, [open]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('请填写项目名称。');
      return;
    }
    const trimmedKey = key.trim().toUpperCase();
    if (trimmedKey && !/^[A-Z][A-Z0-9_-]{1,15}$/.test(trimmedKey)) {
      setError('项目标识需以字母开头，由 2-16 位大写字母、数字或下划线组成。');
      return;
    }
    setSubmitting(true);
    try {
      const project = await api.post<Project>('/projects', {
        name: name.trim(),
        key: trimmedKey || undefined,
        description: description.trim(),
      });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      toast('项目已创建', 'success');
      onClose();
      navigate(`/projects/${project.id}`);
    } catch (createError) {
      setError(createError instanceof ApiError ? createError.message : '创建项目失败，请稍后重试。');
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
      title="创建项目"
      size="md"
      footer={
        <>
          <Button variant="ghost" disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="project-create-form" loading={submitting}>
            创建项目
          </Button>
        </>
      }
    >
      <form id="project-create-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <FormField label="项目名称" htmlFor="project-name" required>
          <input
            id="project-name"
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            placeholder="例如：Hearth Web 客户端"
            autoFocus
            disabled={submitting}
          />
        </FormField>
        <FormField label="项目标识（可选）" htmlFor="project-key" hint="用于任务编号前缀，例如 HEARTH。留空时由服务端生成。">
          <input
            id="project-key"
            className="input"
            value={key}
            onChange={(event) => setKey(event.target.value.toUpperCase())}
            maxLength={16}
            placeholder="HEARTH"
            disabled={submitting}
          />
        </FormField>
        <FormField label="项目简介" htmlFor="project-description">
          <textarea
            id="project-description"
            className="textarea"
            rows={4}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="这个项目要解决什么问题？"
            disabled={submitting}
          />
        </FormField>
      </form>
    </Modal>
  );
}

export function ProjectsListPage() {
  const navigate = useNavigate();
  const [createOpen, setCreateOpen] = useState(false);
  const projectsQuery = useQuery<ListResponse<Project>>({
    queryKey: ['projects'],
    queryFn: () => api.get<ListResponse<Project>>('/projects', { silent: true }),
    staleTime: 15 * 1000,
  });
  const projects = projectsQuery.data?.items || [];

  return (
    <div className="page projects-page">
      <div className="page-heading">
        <div>
          <h1>协作项目</h1>
          <p>用看板组织任务，把讨论、反馈和进度放在同一处。</p>
        </div>
        <Button variant="primary" icon={<Icon name="plus" size={16} />} onClick={() => setCreateOpen(true)}>
          创建项目
        </Button>
      </div>

      {projectsQuery.isLoading ? (
        <LoadingState label="正在加载项目…" />
      ) : projectsQuery.isError ? (
        <ErrorState error={projectsQuery.error} onRetry={() => void projectsQuery.refetch()} />
      ) : projects.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon="projects"
            title="还没有项目"
            description="创建一个项目，邀请成员，开始用任务看板协作。"
            action={
              <Button variant="primary" icon={<Icon name="plus" size={16} />} onClick={() => setCreateOpen(true)}>
                创建项目
              </Button>
            }
          />
        </div>
      ) : (
        <div className="project-grid">
          {projects.map((project) => (
            <button
              type="button"
              className="project-card"
              key={project.id}
              onClick={() => navigate(`/projects/${project.id}`)}
            >
              <span className="project-card-top">
                <span className="project-key">{project.key}</span>
                {project.role && (
                  <span className={cx('tag', `tag-project-${project.role}`)}>
                    {projectRoleLabels[project.role] || project.role}
                  </span>
                )}
              </span>
              <strong className="project-card-name">{project.name}</strong>
              <span className="project-card-description">{project.description || '暂无项目简介'}</span>
              <span className="project-card-stats">
                <span><Icon name="users" size={14} /> {project.memberCount} 位成员</span>
                <span><Icon name="task" size={14} /> {project.openTasks} 个待完成</span>
                <span className="is-done"><Icon name="circle-check" size={14} /> {project.doneTasks} 个已完成</span>
              </span>
            </button>
          ))}
        </div>
      )}

      <CreateProjectModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}

interface TaskModalProps {
  open: boolean;
  onClose: () => void;
  projectId: number;
  detail: ProjectDetail;
  task: Task | null;
  tasks: Task[];
  canEdit: boolean;
}

const TASK_EVENTS = [
  { value: 'task.created', label: '创建任务' },
  { value: 'task.assigned', label: '分配任务' },
  { value: 'task.completed', label: '完成任务' },
  { value: 'task.updated', label: '更新任务' },
];

function TaskModal({ open, onClose, projectId, detail, task, tasks, canEdit }: TaskModalProps) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<TaskType>('task');
  const [status, setStatus] = useState('todo');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [dependsOnIds, setDependsOnIds] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (task) {
      setTitle(task.title);
      setDescription(task.description || '');
      setType((task.type as TaskType) || 'task');
      setStatus(task.status);
      setPriority((task.priority as TaskPriority) || 'medium');
      setAssigneeId(task.assignee ? String(task.assignee.id) : '');
      setDueDate(toDateInputValue(task.dueDate));
      setExternalUrl(task.externalUrl || '');
      setDependsOnIds(task.dependsOn || []);
    } else {
      setTitle('');
      setDescription('');
      setType('task');
      setStatus(detail.statuses[0] || 'todo');
      setPriority('medium');
      setAssigneeId('');
      setDueDate('');
      setExternalUrl('');
      setDependsOnIds([]);
    }
    // 只在打开或切换到另一条任务时重置表单，避免后台刷新覆盖正在编辑的内容。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id]);

  const statuses = useMemo(() => {
    const values = [...(detail.statuses || [])];
    if (task && !values.includes(task.status)) values.push(task.status);
    return values.length > 0 ? values : ['todo', 'in_progress', 'done'];
  }, [detail.statuses, task]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['project', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['project', 'tasks', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
  };

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError('请填写任务标题。');
      return;
    }
    setSaving(true);
    setError('');
    const common = {
      title: title.trim(),
      description: description.trim(),
      status,
      priority,
      assigneeId: assigneeId ? Number(assigneeId) : null,
      dueDate: dueDate ? dateInputToRfc3339(dueDate) ?? null : null,
      externalUrl: externalUrl.trim(),
      dependsOnIds,
    };
    try {
      if (task) {
        await api.patch<Task>(`/tasks/${task.id}`, common);
        toast('任务已更新', 'success');
      } else {
        await api.post<Task>(`/projects/${projectId}/tasks`, {
          ...common,
          type,
          assigneeId: assigneeId ? Number(assigneeId) : undefined,
          dueDate: dueDate ? dateInputToRfc3339(dueDate) : undefined,
        });
        toast('任务已创建', 'success');
      }
      invalidate();
      onClose();
    } catch (saveError) {
      setError(saveError instanceof ApiError ? saveError.message : '任务保存失败，请稍后重试。');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!task) return;
    const confirmed = await confirm({
      title: '删除任务',
      message: `确认删除任务「${task.title}」？删除后无法恢复。`,
      confirmText: '删除任务',
      danger: true,
    });
    if (!confirmed) return;
    setSaving(true);
    setError('');
    try {
      await api.delete(`/tasks/${task.id}`);
      toast('任务已删除', 'success');
      invalidate();
      onClose();
    } catch (deleteError) {
      setError(deleteError instanceof ApiError ? deleteError.message : '删除失败，请稍后重试。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title={task ? (canEdit ? '编辑任务' : '任务详情') : '新建任务'}
      size="md"
      footer={
        canEdit ? (
          <>
            {task && (
              <Button
                variant="danger"
                className="modal-footer-left"
                disabled={saving}
                icon={<Icon name="trash" size={15} />}
                onClick={() => void handleDelete()}
              >
                删除
              </Button>
            )}
            <Button variant="ghost" disabled={saving} onClick={onClose}>
              取消
            </Button>
            <Button variant="primary" type="submit" form="task-form" loading={saving}>
              {task ? '保存修改' : '创建任务'}
            </Button>
          </>
        ) : (
          <Button variant="ghost" onClick={onClose}>
            关闭
          </Button>
        )
      }
    >
      <form id="task-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <FormField label="标题" htmlFor="task-title" required>
          <input
            id="task-title"
            className="input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={200}
            disabled={!canEdit || saving}
            autoFocus={canEdit}
          />
        </FormField>
        <FormField label="描述" htmlFor="task-description">
          <textarea
            id="task-description"
            className="textarea"
            rows={4}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            disabled={!canEdit || saving}
          />
        </FormField>
        <div className="form-row two-cols">
          <FormField label="类型" htmlFor="task-type">
            <select
              id="task-type"
              className="select"
              value={type}
              onChange={(event) => setType(event.target.value as TaskType)}
              disabled={!canEdit || saving || Boolean(task)}
            >
              {taskTypeList.map((item) => (
                <option value={item} key={item}>
                  {taskTypeLabels[item]}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="状态" htmlFor="task-status">
            <select
              id="task-status"
              className="select"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              disabled={!canEdit || saving}
            >
              {statuses.map((item) => (
                <option value={item} key={item}>
                  {statusLabel(item, statuses)}
                </option>
              ))}
            </select>
          </FormField>
        </div>
        <div className="form-row two-cols">
          <FormField label="优先级" htmlFor="task-priority">
            <select
              id="task-priority"
              className="select"
              value={priority}
              onChange={(event) => setPriority(event.target.value as TaskPriority)}
              disabled={!canEdit || saving}
            >
              {priorityList.map((item) => (
                <option value={item} key={item}>
                  {priorityLabels[item]}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="截止日期" htmlFor="task-due-date">
            <input
              id="task-due-date"
              className="input"
              type="date"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
              disabled={!canEdit || saving}
            />
          </FormField>
        </div>
        <FormField label="负责人" htmlFor="task-assignee">
          <select
            id="task-assignee"
            className="select"
            value={assigneeId}
            onChange={(event) => setAssigneeId(event.target.value)}
            disabled={!canEdit || saving}
          >
            <option value="">未分配</option>
            {detail.members.map((member) => (
              <option value={member.user.id} key={member.user.id}>
                {member.user.displayName || member.user.username}（@{member.user.username}）
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="外部链接" htmlFor="task-external-url" hint="PR、Issue、设计稿等 http(s) 地址，详情页可直接打开。">
          <input
            id="task-external-url"
            className="input"
            type="url"
            value={externalUrl}
            onChange={(event) => setExternalUrl(event.target.value)}
            placeholder="https://…"
            disabled={!canEdit || saving}
          />
        </FormField>
        {task?.externalUrl && (
          <p className="form-note">
            <a href={task.externalUrl} target="_blank" rel="noopener noreferrer">打开外部链接</a>
          </p>
        )}
        <FormField label="被阻塞于" htmlFor="task-depends-on" hint="只能选择同一项目中的其他任务；按住 Ctrl/Command 多选。">
          <select
            id="task-depends-on"
            className="select task-dependency-select"
            multiple
            size={Math.min(6, Math.max(2, tasks.length - 1 || 1))}
            value={dependsOnIds.map(String)}
            onChange={(event) => setDependsOnIds(Array.from(event.target.selectedOptions, (option) => Number(option.value)))}
            disabled={!canEdit || saving}
          >
            {tasks.filter((candidate) => candidate.id !== task?.id).map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.key} · {candidate.title}（{statusLabel(candidate.status, detail.statuses)}）
              </option>
            ))}
          </select>
        </FormField>
        {task?.feedbackId && (
          <p className="form-note">该任务由社区反馈 #{task.feedbackId} 转换而来。</p>
        )}
      </form>
    </Modal>
  );
}

interface AddMemberModalProps {
  open: boolean;
  onClose: () => void;
  projectId: number;
  excludeIds: number[];
}

function AddMemberModal({ open, onClose, projectId, excludeIds }: AddMemberModalProps) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handlePick(user: { id: number; displayName?: string; username: string }) {
    setBusy(true);
    setError('');
    try {
      await api.post(`/projects/${projectId}/members`, { userId: user.id });
      toast(`已将 ${user.displayName || user.username} 加入项目`, 'success');
      void queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      onClose();
    } catch (pickError) {
      setError(pickError instanceof ApiError ? pickError.message : '添加成员失败，请稍后重试。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="添加项目成员"
      size="sm"
      footer={
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          关闭
        </Button>
      }
    >
      {error && (
        <div className="form-error-banner" role="alert">
          <Icon name="alert" size={17} />
          <span>{error}</span>
        </div>
      )}
      <UserSearch
        onPick={(user) => void handlePick(user)}
        excludeIds={excludeIds}
        actionLabel="添加"
        busy={busy}
        emptyHint="搜索要加入项目的成员。"
        autoFocus
      />
    </Modal>
  );
}

interface BindGroupModalProps {
  open: boolean;
  onClose: () => void;
  projectId: number;
  existingGroupIds: number[];
}

function BindGroupModal({ open, onClose, projectId, existingGroupIds }: BindGroupModalProps) {
  const queryClient = useQueryClient();
  const [groupId, setGroupId] = useState('');
  const [isPrimary, setIsPrimary] = useState(false);
  const [events, setEvents] = useState<string[]>(['task.created', 'task.assigned', 'task.completed']);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const groupsQuery = useQuery<ListResponse<Group>>({
    queryKey: ['groups'],
    queryFn: () => api.get<ListResponse<Group>>('/groups', { silent: true }),
    enabled: open,
    staleTime: 15 * 1000,
  });

  const availableGroups = (groupsQuery.data?.items || []).filter(
    (group) =>
      !existingGroupIds.includes(group.id) &&
      (group.role === 'owner' || group.role === 'admin'),
  );

  useEffect(() => {
    if (open) {
      setError('');
      setGroupId('');
      setIsPrimary(false);
      setEvents(['task.created', 'task.assigned', 'task.completed']);
    }
  }, [open]);

  function toggleEvent(value: string) {
    setEvents((current) =>
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value],
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!groupId) {
      setError('请选择要绑定的群聊。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.post(`/projects/${projectId}/groups`, {
        groupId: Number(groupId),
        isPrimary,
        events,
      });
      toast('群聊已绑定', 'success');
      void queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      onClose();
    } catch (bindError) {
      setError(bindError instanceof ApiError ? bindError.message : '绑定失败，请稍后重试。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title="绑定项目群聊"
      size="md"
      footer={
        <>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="bind-group-form" loading={saving} disabled={!groupId}>
            绑定群聊
          </Button>
        </>
      }
    >
      <form id="bind-group-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        {groupsQuery.isLoading ? (
          <LoadingState compact label="正在加载群聊…" />
        ) : groupsQuery.isError ? (
          <ErrorState error={groupsQuery.error} compact onRetry={() => void groupsQuery.refetch()} />
        ) : availableGroups.length === 0 ? (
          <p className="form-note">没有可绑定的群聊。你需要是某个群聊的群主或管理员，并且该群尚未绑定到本项目。</p>
        ) : (
          <>
            <FormField label="群聊" htmlFor="bind-group-select" required>
              <select
                id="bind-group-select"
                className="select"
                value={groupId}
                onChange={(event) => setGroupId(event.target.value)}
                disabled={saving}
              >
                <option value="">请选择群聊</option>
                {availableGroups.map((group) => (
                  <option value={group.id} key={group.id}>
                    {group.name}（{group.memberCount} 位成员）
                  </option>
                ))}
              </select>
            </FormField>
            <Switch
              checked={isPrimary}
              onChange={setIsPrimary}
              label="设为主群"
              description="同一个项目只保留一个主群，新主群会解除原有主群标记。"
              disabled={saving}
            />
            <div className="checkbox-group">
              <span className="checkbox-group-label">同步事件</span>
              {TASK_EVENTS.map((item) => (
                <label className="check-row" key={item.value}>
                  <input
                    type="checkbox"
                    checked={events.includes(item.value)}
                    onChange={() => toggleEvent(item.value)}
                    disabled={saving}
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}

interface ProjectSettingsProps {
  detail: ProjectDetail;
  projectId: number;
  canManage: boolean;
  canDelete: boolean;
}

function ProjectSettings({ detail, projectId, canManage, canDelete }: ProjectSettingsProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [name, setName] = useState(detail.project.name);
  const [description, setDescription] = useState(detail.project.description || '');
  const [statusesText, setStatusesText] = useState((detail.statuses || []).join(', '));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canManage) return;
    setError('');
    if (!name.trim()) {
      setError('请填写项目名称。');
      return;
    }
    const statuses = Array.from(
      new Set(
        statusesText
          .replace(/，/g, ',')
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    );
    if (statuses.length === 0) {
      setError('至少需要一个任务状态。');
      return;
    }
    setSaving(true);
    try {
      await api.patch<Project>(`/projects/${projectId}`, {
        name: name.trim(),
        description: description.trim(),
        statuses,
      });
      toast('项目设置已保存', 'success');
      void queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    } catch (saveError) {
      setError(saveError instanceof ApiError ? saveError.message : '保存失败，请稍后重试。');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    const confirmed = await confirm({
      title: '删除项目',
      message: `确认删除项目「${detail.project.name}」？项目任务、成员绑定和群关联都会一并移除。`,
      confirmText: '删除项目',
      danger: true,
    });
    if (!confirmed) return;
    setDeleting(true);
    setError('');
    try {
      await api.delete(`/projects/${projectId}`);
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      toast('项目已删除', 'success');
      navigate('/projects');
    } catch (deleteError) {
      setError(deleteError instanceof ApiError ? deleteError.message : '删除失败，请稍后重试。');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="project-settings-grid">
      <form className="panel project-settings-form" onSubmit={handleSubmit}>
        <div className="section-heading">
          <h2>项目资料</h2>
        </div>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <FormField label="项目名称" htmlFor="project-settings-name" required>
          <input
            id="project-settings-name"
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={!canManage || saving}
            maxLength={80}
          />
        </FormField>
        <FormField label="项目简介" htmlFor="project-settings-description">
          <textarea
            id="project-settings-description"
            className="textarea"
            rows={5}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            disabled={!canManage || saving}
          />
        </FormField>
        <FormField label="任务状态" htmlFor="project-settings-statuses" hint="用逗号分隔，例如 todo, in_progress, done。修改状态不会自动迁移任务。">
          <input
            id="project-settings-statuses"
            className="input"
            value={statusesText}
            onChange={(event) => setStatusesText(event.target.value)}
            disabled={!canManage || saving}
          />
        </FormField>
        {canManage && (
          <div className="form-actions">
            <Button variant="primary" type="submit" loading={saving}>
              保存项目设置
            </Button>
          </div>
        )}
      </form>

      <div className="panel project-danger-zone">
        <div className="section-heading">
          <h2>危险操作</h2>
        </div>
        <p className="muted-text">删除项目后，任务、成员和群绑定都无法恢复。</p>
        {canDelete ? (
          <Button
            variant="danger"
            icon={<Icon name="trash" size={16} />}
            loading={deleting}
            disabled={saving}
            onClick={() => void handleDelete()}
          >
            删除项目
          </Button>
        ) : (
          <p className="form-note">只有项目负责人可以删除项目。</p>
        )}
      </div>
    </div>
  );
}

export function ProjectDetailPage() {
  const { id } = useParams();
  const projectId = Number(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const confirm = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const [view, setView] = useState<'list' | 'board' | 'flow' | 'members' | 'groups' | 'docs' | 'settings'>('board');
  const [taskOpen, setTaskOpen] = useState(false);
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [bindModalOpen, setBindModalOpen] = useState(false);
  const [openedTaskParam, setOpenedTaskParam] = useState<number | null>(null);
  const [memberBusyId, setMemberBusyId] = useState<number | null>(null);
  const [linkBusyId, setLinkBusyId] = useState<number | null>(null);

  const validId = Number.isFinite(projectId) && projectId > 0;

  const detailQuery = useQuery<ProjectDetail>({
    queryKey: ['project', projectId],
    queryFn: () => api.get<ProjectDetail>(`/projects/${projectId}`, { silent: true }),
    enabled: validId,
    staleTime: 5 * 1000,
  });

  const tasksQuery = useQuery<ListResponse<Task>>({
    queryKey: ['project', 'tasks', projectId],
    queryFn: () => api.get<ListResponse<Task>>(`/projects/${projectId}/tasks`, { silent: true }),
    enabled: validId,
    staleTime: 5 * 1000,
  });

  const dependenciesQuery = useQuery<ProjectDependencies>({
    queryKey: ['project', 'dependencies', projectId],
    queryFn: () => api.get<ProjectDependencies>(`/projects/${projectId}/dependencies`, { silent: true }),
    enabled: validId && view === 'flow',
    staleTime: 5 * 1000,
  });

  const detail = detailQuery.data;
  const tasks = tasksQuery.data?.items || [];
  const project = detail?.project;
  const role = detail?.myRole ?? project?.role ?? null;
  const isAdmin = user?.role === 'admin';
  const canManage = role === 'owner' || role === 'admin' || isAdmin;
  const canEditTasks = role !== null || isAdmin;
  const canDelete = role === 'owner' || isAdmin;
  const taskParam = searchParams.get('task');
  const taskIdFromQuery = taskParam && /^\d+$/.test(taskParam) ? Number(taskParam) : null;

  const statuses = useMemo(() => {
    const values = [...(detail?.statuses || [])];
    for (const task of tasks) {
      if (!values.includes(task.status)) values.push(task.status);
    }
    return values.length > 0 ? values : ['todo', 'in_progress', 'done'];
  }, [detail?.statuses, tasks]);

  // 支持通过通知链接 /projects/{id}?task={taskId} 直接打开任务。
  useEffect(() => {
    if (taskIdFromQuery === null) {
      setOpenedTaskParam(null);
      return;
    }
    if (openedTaskParam === taskIdFromQuery || tasksQuery.isLoading || tasksQuery.isError) return;
    const target = tasks.find((task) => task.id === taskIdFromQuery);
    setOpenedTaskParam(taskIdFromQuery);
    if (target) {
      setActiveTask(target);
      setTaskOpen(true);
    } else {
      toast('任务不存在，或你暂时没有查看权限。', 'info');
    }
    // 只在任务列表加载完成或链接任务变化时触发。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskIdFromQuery, tasksQuery.isLoading, tasksQuery.isError, openedTaskParam]);

  const invalidateProject = () => {
    void queryClient.invalidateQueries({ queryKey: ['project', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['project', 'tasks', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
  };

  function openTask(task: Task) {
    setActiveTask(task);
    setTaskOpen(true);
  }

  function closeTaskModal() {
    setTaskOpen(false);
    setActiveTask(null);
    if (searchParams.has('task')) {
      const next = new URLSearchParams(searchParams);
      next.delete('task');
      setSearchParams(next, { replace: true });
    }
  }

  async function changeMemberRole(member: ProjectMember, nextRole: ProjectRole) {
    const displayName = member.user.displayName || member.user.username;
    const action = nextRole === 'admin' ? '设为管理员' : nextRole === 'owner' ? '移交负责人' : '取消管理员';
    const confirmed = await confirm({
      title: action,
      message:
        nextRole === 'owner'
          ? `确认将项目负责人转交给 ${displayName}？移交后你将成为项目管理员。`
          : `确认将 ${displayName} ${action}？`,
      confirmText: '确认',
      danger: nextRole === 'member',
    });
    if (!confirmed) return;
    setMemberBusyId(member.user.id);
    try {
      await api.post(`/projects/${projectId}/members`, { userId: member.user.id, role: nextRole });
      toast(nextRole === 'owner' ? '已移交项目负责人' : nextRole === 'admin' ? '已设为项目管理员' : '已取消管理员', 'success');
      invalidateProject();
    } catch (roleError) {
      toast(roleError instanceof ApiError ? roleError.message : '操作失败，请稍后重试。', 'error');
    } finally {
      setMemberBusyId(null);
    }
  }

  async function removeMember(member: ProjectMember) {
    const displayName = member.user.displayName || member.user.username;
    const confirmed = await confirm({
      title: '移出项目',
      message: `确认将 ${displayName} 移出这个项目？`,
      confirmText: '移出',
      danger: true,
    });
    if (!confirmed) return;
    setMemberBusyId(member.user.id);
    try {
      await api.delete(`/projects/${projectId}/members/${member.user.id}`);
      toast('已移出项目成员', 'success');
      invalidateProject();
    } catch (removeError) {
      toast(removeError instanceof ApiError ? removeError.message : '操作失败，请稍后重试。', 'error');
    } finally {
      setMemberBusyId(null);
    }
  }

  async function unbindGroup(link: ProjectGroupLink) {
    const confirmed = await confirm({
      title: '解除群绑定',
      message: `确认解除项目与群聊「${link.groupName}」的绑定？之后项目事件不再同步到该群。`,
      confirmText: '解除绑定',
      danger: true,
    });
    if (!confirmed) return;
    setLinkBusyId(link.groupId);
    try {
      await api.delete(`/projects/${projectId}/groups/${link.groupId}`);
      toast('已解除群绑定', 'success');
      invalidateProject();
    } catch (unbindError) {
      toast(unbindError instanceof ApiError ? unbindError.message : '操作失败，请稍后重试。', 'error');
    } finally {
      setLinkBusyId(null);
    }
  }

  if (!validId) {
    return (
      <div className="page">
        <ErrorState message="项目编号无效。" />
        <Button variant="secondary" onClick={() => navigate('/projects')}>
          返回项目列表
        </Button>
      </div>
    );
  }

  if (detailQuery.isLoading) {
    return (
      <div className="page">
        <LoadingState label="正在加载项目…" />
      </div>
    );
  }

  if (detailQuery.isError || !detail || !project) {
    return (
      <div className="page">
        <button type="button" className="back-link" onClick={() => navigate('/projects')}>
          <Icon name="arrow-left" size={16} />
          返回协作项目
        </button>
        <ErrorState error={detailQuery.error} onRetry={() => void detailQuery.refetch()} />
      </div>
    );
  }

  return (
    <div className="page project-detail-page">
      <button type="button" className="back-link" onClick={() => navigate('/projects')}>
        <Icon name="arrow-left" size={16} />
        返回协作项目
      </button>

      <header className="project-header">
        <div className="project-header-main">
          <div className="project-header-title">
            <span className="project-key project-key-lg">{project.key}</span>
            <h1>{project.name}</h1>
            {role && (
              <span className={cx('tag', `tag-project-${role}`)}>
                {projectRoleLabels[role] || role}
              </span>
            )}
            {isAdmin && role === null && <span className="tag tag-brand">平台管理员</span>}
          </div>
          <p className="project-description">{project.description || '这个项目还没有填写简介。'}</p>
        </div>
        {canEditTasks && (
          <Button
            variant="primary"
            icon={<Icon name="plus" size={16} />}
            onClick={() => {
              setActiveTask(null);
              setTaskOpen(true);
            }}
          >
            新建任务
          </Button>
        )}
      </header>

      <div className="project-stats-row">
        <div className="stat-card">
          <span className="stat-label">成员</span>
          <strong>{detail.members.length}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">任务总数</span>
          <strong>{project.totalTasks ?? tasks.length}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">已完成</span>
          <strong>{project.doneTasks}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">进行中</span>
          <strong>{project.inProgressTasks ?? 0}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">逾期数</span>
          <strong>{project.overdueTasks ?? 0}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">已绑定群聊</span>
          <strong>{detail.groupLinks.length}</strong>
        </div>
      </div>

      <div className="page-toolbar project-tabs">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: 'list', label: '列表' },
            { value: 'board', label: '看板' },
            { value: 'flow', label: '流程图' },
            { value: 'docs', label: '文档' },
            { value: 'members', label: '成员', count: detail.members.length },
            { value: 'groups', label: '群绑定', count: detail.groupLinks.length },
            ...(canManage ? [{ value: 'settings' as const, label: '项目设置' }] : []),
          ]}
        />
      </div>

      {view === 'list' && (
        <ProjectTaskListView tasks={tasks} statuses={detail.statuses} onOpen={openTask} />
      )}

      {view === 'flow' && (
        dependenciesQuery.isLoading ? (
          <LoadingState label="正在加载依赖关系…" />
        ) : dependenciesQuery.isError ? (
          <ErrorState error={dependenciesQuery.error} onRetry={() => void dependenciesQuery.refetch()} />
        ) : (
          <ProjectTaskFlowView
            tasks={dependenciesQuery.data?.tasks || []}
            edges={dependenciesQuery.data?.edges || []}
            statuses={detail.statuses}
          />
        )
      )}

      {view === 'docs' && <ProjectDocsView projectId={projectId} canEdit={canEditTasks} />}

      {view === 'board' && (
        <section className="project-board-section">
          {tasksQuery.isLoading ? (
            <LoadingState label="正在加载任务…" />
          ) : tasksQuery.isError ? (
            <ErrorState error={tasksQuery.error} onRetry={() => void tasksQuery.refetch()} />
          ) : (
            <div className="task-board">
              {statuses.map((status) => {
                const columnTasks = tasks.filter((task) => task.status === status);
                return (
                  <div className="board-column" key={status}>
                    <div className="board-column-head">
                      <h3>{statusLabel(status, detail.statuses)}</h3>
                      <span className="count-chip">{columnTasks.length}</span>
                    </div>
                    <div className="board-column-body">
                      {columnTasks.length === 0 ? (
                        <p className="board-empty">暂无任务</p>
                      ) : (
                        columnTasks.map((task) => {
                          const overdue = task.dueDate && task.status !== 'done' && isOverdue(task.dueDate);
                          return (
                            <button
                              type="button"
                              className={cx('task-card', overdue && 'is-overdue')}
                              key={task.id}
                              onClick={() => openTask(task)}
                            >
                              <span className="task-card-top">
                                <span className="task-key">{task.key}</span>
                                <span className={cx('tag', 'tag-task-type')}>{taskTypeLabels[task.type] || task.type}</span>
                              </span>
                              <strong className="task-card-title">{task.title}</strong>
                              <span className="task-card-meta">
                                <span className={cx('priority-dot', `priority-${task.priority}`)}>
                                  {priorityLabels[task.priority] || task.priority}
                                </span>
                                {task.assignee && (
                                  <span className="meta-person">
                                    <Avatar
                                      name={task.assignee.displayName || task.assignee.username}
                                      src={task.assignee.avatar}
                                      size={20}
                                    />
                                    {task.assignee.displayName || task.assignee.username}
                                  </span>
                                )}
                                {task.dueDate && (
                                  <span className={cx('task-due', overdue && 'is-overdue')}>
                                    <Icon name="calendar" size={13} />
                                    {formatDueDate(task.dueDate)}
                                  </span>
                                )}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {view === 'members' && (
        <section className="panel project-members-panel">
          <div className="section-heading">
            <h2>项目成员 <span className="count-chip">{detail.members.length}</span></h2>
            {canManage && (
              <Button
                variant="secondary"
                size="sm"
                icon={<Icon name="plus" size={15} />}
                onClick={() => setMemberModalOpen(true)}
              >
                添加成员
              </Button>
            )}
          </div>
          <ul className="project-member-list">
            {detail.members.map((member) => {
              const memberName = member.user.displayName || member.user.username;
              const isOwner = member.role === 'owner';
              const canChangeRole = role === 'owner' && member.user.id !== user?.id && !isOwner;
              const canDemote = role === 'owner' && member.role === 'admin' && member.user.id !== user?.id;
              const canRemove = canManage && !isOwner && member.user.id !== user?.id;
              const busy = memberBusyId === member.user.id;
              return (
                <li className="project-member-row" key={member.user.id}>
                  <div className="project-member-main">
                    <Avatar name={memberName} src={member.user.avatar} size={38} />
                    <div className="project-member-copy">
                      <strong>
                        {memberName}
                        {member.user.id === user?.id && <span className="self-mark">我</span>}
                      </strong>
                      <span>
                        @{member.user.username}
                        {member.user.kind === 'agent' ? ' · Agent' : ''}
                      </span>
                    </div>
                    <span className={cx('tag', `tag-project-${member.role}`)}>
                      {projectRoleLabels[member.role] || member.role}
                    </span>
                  </div>
                  {(canChangeRole || canDemote || canRemove) && (
                    <div className="project-member-actions">
                      {canChangeRole && member.role === 'member' && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          icon={<Icon name="shield" size={14} />}
                          onClick={() => void changeMemberRole(member, 'admin')}
                        >
                          设为管理员
                        </Button>
                      )}
                      {canDemote && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          icon={<Icon name="shield" size={14} />}
                          onClick={() => void changeMemberRole(member, 'member')}
                        >
                          取消管理员
                        </Button>
                      )}
                      {canChangeRole && member.role === 'member' && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          icon={<Icon name="crown" size={14} />}
                          onClick={() => void changeMemberRole(member, 'owner')}
                        >
                          移交负责人
                        </Button>
                      )}
                      {canRemove && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-danger"
                          disabled={busy}
                          icon={<Icon name="trash" size={14} />}
                          onClick={() => void removeMember(member)}
                        >
                          移出
                        </Button>
                      )}
                    </div>
                  )}
                  {role === 'owner' && member.user.id === user?.id && (
                    <span className="project-member-self-note">项目负责人</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {view === 'groups' && (
        <section className="panel project-groups-panel">
          <div className="section-heading">
            <h2>群聊绑定 <span className="count-chip">{detail.groupLinks.length}</span></h2>
            {canManage && (
              <Button
                variant="secondary"
                size="sm"
                icon={<Icon name="link" size={15} />}
                onClick={() => setBindModalOpen(true)}
              >
                绑定群聊
              </Button>
            )}
          </div>
          {detail.groupLinks.length === 0 ? (
            <EmptyState
              compact
              icon="link"
              title="还没有绑定群聊"
              description="绑定群聊后，任务创建、分配和完成事件会自动同步到群里。"
            />
          ) : (
            <ul className="project-group-list">
              {detail.groupLinks.map((link) => (
                <li className="project-group-row" key={link.groupId}>
                  <div className="project-group-main">
                    <span className="project-group-icon">
                      <Icon name="users" size={20} />
                    </span>
                    <div>
                      <strong>
                        {link.groupName}
                        {link.isPrimary && <span className="tag tag-brand">主群</span>}
                      </strong>
                      <span className="project-group-events">
                        {(link.events && link.events.length > 0 ? link.events : []).map((event) => (
                          <span className="event-chip" key={event}>
                            {TASK_EVENTS.find((item) => item.value === event)?.label || event}
                          </span>
                        ))}
                        {(!link.events || link.events.length === 0) && '未订阅事件'}
                      </span>
                    </div>
                  </div>
                  {canManage && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-danger"
                      loading={linkBusyId === link.groupId}
                      icon={<Icon name="trash" size={14} />}
                      onClick={() => void unbindGroup(link)}
                    >
                      解除绑定
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {view === 'settings' && canManage && (
        <ProjectSettings
          detail={detail}
          projectId={projectId}
          canManage={canManage}
          canDelete={canDelete}
        />
      )}

      <TaskModal
        open={taskOpen}
        onClose={closeTaskModal}
        projectId={projectId}
        detail={detail}
        task={activeTask}
        tasks={tasks}
        canEdit={canEditTasks}
      />
      <AddMemberModal
        open={memberModalOpen}
        onClose={() => setMemberModalOpen(false)}
        projectId={projectId}
        excludeIds={detail.members.map((member) => member.user.id)}
      />
      <BindGroupModal
        open={bindModalOpen}
        onClose={() => setBindModalOpen(false)}
        projectId={projectId}
        existingGroupIds={detail.groupLinks.map((link) => link.groupId)}
      />
    </div>
  );
}
