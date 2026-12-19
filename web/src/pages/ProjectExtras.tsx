import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ListResponse, ProjectDoc, Task, TaskDependency } from '../types';
import { api, ApiError } from '../lib/api';
import { cx, formatDueDate, priorityLabels, statusLabel, taskTypeLabels } from '../lib/format';
import { toast } from '../lib/toast';
import { useConfirm } from '../components/ConfirmProvider';
import { Button } from '../components/Button';
import { FormField } from '../components/FormField';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { MessageText } from '../components/MessageText';

export function ProjectTaskListView({
  tasks,
  statuses,
  onOpen,
}: {
  tasks: Task[];
  statuses: string[];
  onOpen: (task: Task) => void;
}) {
  if (tasks.length === 0) {
    return <EmptyState icon="task" title="还没有任务" description="切换到看板或点击“新建任务”开始协作。" />;
  }
  return (
    <div className="task-list-view">
      {tasks.map((task) => (
        <button type="button" className={cx('task-list-row', task.dueDate && task.status !== 'done' && 'is-overdue')} key={task.id} onClick={() => onOpen(task)}>
          <span className="task-key">{task.key}</span>
          <span className="task-list-title">{task.title}</span>
          <span className="task-list-meta">
            <span className="tag tag-task-type">{taskTypeLabels[task.type] || task.type}</span>
            <span>{statusLabel(task.status, statuses)}</span>
            <span className={cx('priority-dot', `priority-${task.priority}`)}>{priorityLabels[task.priority] || task.priority}</span>
            {task.dueDate && <span>{formatDueDate(task.dueDate)}</span>}
          </span>
        </button>
      ))}
    </div>
  );
}

let mermaidElkRegistered = false;

function escapeMermaidText(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

function buildFlowchart(tasks: Task[], edges: TaskDependency[], statuses: string[]) {
  if (tasks.length === 0) return '';
  const ids = new Map(tasks.map((task, index) => [task.id, `n${index}`]));
  const palette = ['#eef2ff', '#fef3c7', '#dcfce7', '#fee2e2', '#f3e8ff', '#e0f2fe'];
  const lines = ['---', 'config:', '  layout: elk', '---', 'flowchart LR'];
  tasks.forEach((task, index) => {
    lines.push(`  n${index}["${escapeMermaidText(`${task.key} · ${task.title}`)}"]`);
  });
  edges.forEach((edge) => {
    const from = ids.get(edge.taskId);
    const to = ids.get(edge.dependsOnId);
    if (from && to) lines.push(`  ${from} --> ${to}`);
  });
  tasks.forEach((task, index) => {
    const statusIndex = Math.max(0, statuses.indexOf(task.status));
    lines.push(`  class n${index} status${statusIndex % palette.length}`);
    const type = ['task', 'feature', 'bug', 'test'].includes(task.type) ? task.type : 'task';
    lines.push(`  class n${index} type${type}`);
  });
  palette.forEach((color, index) => {
    lines.push(`  classDef status${index} fill:${color},stroke:#94a3b8,color:#0f172a`);
  });
  lines.push('  classDef typetask stroke-width:1.5px');
  lines.push('  classDef typefeature stroke-width:3px');
  lines.push('  classDef typebug stroke-dasharray:6 4');
  lines.push('  classDef typetest stroke-dasharray:2 3');
  return lines.join('\n');
}

export function ProjectTaskFlowView({
  tasks,
  edges,
  statuses,
}: {
  tasks: Task[];
  edges: TaskDependency[];
  statuses: string[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [rendering, setRendering] = useState(false);
  const definition = useMemo(() => buildFlowchart(tasks, edges, statuses), [tasks, edges, statuses]);

  useEffect(() => {
    if (!definition) return;
    let cancelled = false;
    setRendering(true);
    setError('');
    void (async () => {
      try {
        const [{ default: mermaid }, { default: elkLayouts }] = await Promise.all([
          import('mermaid'),
          import('@mermaid-js/layout-elk'),
        ]);
        if (!mermaidElkRegistered) {
          mermaid.registerLayoutLoaders(elkLayouts);
          mermaidElkRegistered = true;
        }
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'base' });
        const id = `hearth-task-flow-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
        const result = await mermaid.render(id, definition);
        const svg = 'svg' in result ? result.svg : '';
        if (!cancelled && containerRef.current) {
          containerRef.current.innerHTML = svg;
        }
      } catch (renderError) {
        if (!cancelled) {
          setError(renderError instanceof Error ? renderError.message : '流程图渲染失败');
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [definition]);

  if (tasks.length === 0) {
    return <EmptyState icon="projects" title="还没有任务" description="创建任务并添加依赖后，这里会展示流程图。" />;
  }

  return (
    <section className="panel task-flow-section">
      <div className="section-heading">
        <h2>任务流程图</h2>
        <span className="muted-text">填充色表示状态，边框样式表示类型，箭头表示依赖</span>
      </div>
      {error && <div className="form-error-banner" role="alert"><Icon name="alert" size={16} /><span>{error}</span></div>}
      {rendering && <LoadingState compact label="正在用 ELK 渲染流程图…" />}
      <div className="task-flowchart" ref={containerRef} />
    </section>
  );
}

export function ProjectDocsView({ projectId, canEdit }: { projectId: number; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const docsQuery = useQuery<ListResponse<ProjectDoc>>({
    queryKey: ['project', 'docs', projectId],
    queryFn: () => api.get<ListResponse<ProjectDoc>>(`/projects/${projectId}/docs`, { silent: true }),
    staleTime: 10 * 1000,
  });
  const docs = docsQuery.data?.items || [];
  const [activeId, setActiveId] = useState<number | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (docs.length === 0) {
      setActiveId(null);
      return;
    }
    if (activeId === null || !docs.some((doc) => doc.id === activeId)) {
      setActiveId(docs[0].id);
    }
  }, [docs, activeId]);

  const active = docs.find((doc) => doc.id === activeId) || null;

  function openEditor(doc?: ProjectDoc) {
    setEditingId(doc?.id ?? null);
    setTitle(doc?.title || '');
    setBody(doc?.body || '');
    setError('');
    setEditorOpen(true);
  }

  async function saveDoc(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError('请填写文档标题。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (editingId) {
        await api.patch(`/projects/${projectId}/docs/${editingId}`, { title: title.trim(), body });
        toast('文档已更新', 'success');
      } else {
        const created = await api.post<ProjectDoc>(`/projects/${projectId}/docs`, { title: title.trim(), body });
        toast('文档已创建', 'success');
        setActiveId(created.id);
      }
      setEditorOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['project', 'docs', projectId] });
    } catch (saveError) {
      setError(saveError instanceof ApiError ? saveError.message : '保存失败，请稍后重试。');
    } finally {
      setSaving(false);
    }
  }

  async function deleteDoc(doc: ProjectDoc) {
    const ok = await confirm({
      title: '删除文档',
      message: `确认删除文档「${doc.title}」？此操作不可撤销。`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/projects/${projectId}/docs/${doc.id}`);
      toast('文档已删除', 'success');
      setActiveId(null);
      void queryClient.invalidateQueries({ queryKey: ['project', 'docs', projectId] });
    } catch (deleteError) {
      toast(deleteError instanceof ApiError ? deleteError.message : '删除失败，请稍后重试。', 'error');
    }
  }

  return (
    <section className="project-docs-view">
      <div className="section-heading">
        <h2>项目文档 <span className="count-chip">{docs.length}</span></h2>
        {canEdit && (
          <Button variant="primary" size="sm" icon={<Icon name="plus" size={14} />} onClick={() => openEditor()}>
            新建文档
          </Button>
        )}
      </div>
      {docsQuery.isLoading ? (
        <LoadingState label="正在加载文档…" />
      ) : docsQuery.isError ? (
        <ErrorState error={docsQuery.error} onRetry={() => void docsQuery.refetch()} />
      ) : docs.length === 0 ? (
        <EmptyState
          icon="file"
          title="还没有项目文档"
          description="记录约定、设计、操作手册，团队就能在同一处查阅。"
          action={canEdit ? <Button variant="primary" icon={<Icon name="plus" size={16} />} onClick={() => openEditor()}>新建文档</Button> : undefined}
        />
      ) : (
        <div className="project-docs-layout">
          <aside className="project-docs-list panel">
            {docs.map((doc) => (
              <button type="button" className={cx('project-doc-tab', doc.id === activeId && 'is-active')} key={doc.id} onClick={() => setActiveId(doc.id)}>
                <span>{doc.title}</span>
                <small>{doc.updatedBy?.displayName || doc.updatedBy?.username}</small>
              </button>
            ))}
          </aside>
          <article className="project-doc-preview panel">
            {active ? (
              <>
                <div className="section-heading">
                  <h2>{active.title}</h2>
                  {canEdit && (
                    <div className="button-row">
                      <Button variant="secondary" size="sm" onClick={() => openEditor(active)}>编辑</Button>
                      <Button variant="ghost" size="sm" className="text-danger" onClick={() => void deleteDoc(active)}>删除</Button>
                    </div>
                  )}
                </div>
                <div className="project-doc-markdown">
                  <MessageText content={active.body || '（空文档）'} contentType="markdown" idPrefix={`project-doc-${active.id}`} />
                </div>
              </>
            ) : (
              <p className="muted-text">选择一份文档查看。</p>
            )}
          </article>
        </div>
      )}
      <Modal
        open={editorOpen}
        onClose={() => {
          if (!saving) setEditorOpen(false);
        }}
        title={editingId ? '编辑文档' : '新建文档'}
        size="md"
        footer={
          <>
            <Button variant="ghost" disabled={saving} onClick={() => setEditorOpen(false)}>取消</Button>
            <Button variant="primary" type="submit" form="project-doc-form" loading={saving}>保存文档</Button>
          </>
        }
      >
        <form id="project-doc-form" className="form-stack" onSubmit={saveDoc}>
          {error && <div className="form-error-banner" role="alert"><Icon name="alert" size={16} /><span>{error}</span></div>}
          <FormField label="标题" htmlFor="project-doc-title" required>
            <input id="project-doc-title" className="input" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} disabled={saving} />
          </FormField>
          <FormField label="正文（Markdown）" htmlFor="project-doc-body">
            <textarea id="project-doc-body" className="textarea" rows={14} value={body} onChange={(event) => setBody(event.target.value)} maxLength={50000} disabled={saving} />
          </FormField>
        </form>
      </Modal>
    </section>
  );
}
