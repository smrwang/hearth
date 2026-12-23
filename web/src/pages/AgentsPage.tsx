import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AgentAccount,
  AgentCatalog,
  ListResponse,
  TokenInfo,
} from '../types';
import { api, ApiError, appUrl } from '../lib/api';
import { copyToClipboard } from '../lib/clipboard';
import { cx, formatDateTime, relativeTime } from '../lib/format';
import { toast } from '../lib/toast';
import { useAuth } from '../context/AuthContext';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { useConfirm } from '../components/ConfirmProvider';
import { FormField, Segmented } from '../components/FormField';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { Drawer } from '../components/Drawer';
import { EmptyState, ErrorState, LoadingState } from '../components/States';

type Tab = 'agents' | 'tokens' | 'catalog';

function resolveCatalogUrl(url: string) {
  if (/^https?:\/\//i.test(url)) return url;
  return appUrl(url);
}

async function copyWithToast(value: string, label: string) {
  const ok = await copyToClipboard(value);
  toast(ok ? `${label}已复制` : '复制失败，请手动选择文本复制。', ok ? 'success' : 'error');
}

interface AgentFormModalProps {
  open: boolean;
  onClose: () => void;
  agent: AgentAccount | null;
}

function AgentFormModal({ open, onClose, agent }: AgentFormModalProps) {
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setDisplayName(agent?.displayName || '');
    setUsername(agent?.username || '');
    setDescription(agent?.description || '');
    // 只在打开或切换 Agent 时重置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, agent?.id]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!displayName.trim()) {
      setError('请填写 Agent 的显示名称。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (agent) {
        await api.patch<AgentAccount>(`/agents/${agent.id}`, {
          displayName: displayName.trim(),
          description: description.trim(),
        });
        toast('Agent 信息已更新', 'success');
      } else {
        await api.post<AgentAccount>('/agents', {
          displayName: displayName.trim(),
          username: username.trim() || undefined,
          description: description.trim(),
        });
        toast('Agent 已创建', 'success');
      }
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
      onClose();
    } catch (saveError) {
      setError(saveError instanceof ApiError ? saveError.message : '保存失败，请稍后重试。');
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
      title={agent ? '编辑 Agent' : '创建 Agent'}
      size="sm"
      footer={
        <>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="agent-form" loading={saving}>
            {agent ? '保存修改' : '创建 Agent'}
          </Button>
        </>
      }
    >
      <form id="agent-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <FormField label="显示名称" htmlFor="agent-display-name" required>
          <input
            id="agent-display-name"
            className="input"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            maxLength={60}
            placeholder="例如：研发助手"
            autoFocus
            disabled={saving}
          />
        </FormField>
        {!agent && (
          <FormField
            label="用户名（可选）"
            htmlFor="agent-username"
            hint="用于在消息中 @ 提及 Agent；留空时由服务端生成。"
          >
            <input
              id="agent-username"
              className="input"
              value={username}
              onChange={(event) => setUsername(event.target.value.toLowerCase())}
              maxLength={32}
              placeholder="例如：dev-assistant"
              disabled={saving}
            />
          </FormField>
        )}
        <FormField label="简介" htmlFor="agent-description">
          <textarea
            id="agent-description"
            className="textarea"
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={500}
            placeholder="这个 Agent 擅长做什么？"
            disabled={saving}
          />
        </FormField>
      </form>
    </Modal>
  );
}

interface CreateTokenModalProps {
  open: boolean;
  onClose: () => void;
  agent: AgentAccount | null;
  catalog?: AgentCatalog;
  onIssued: (token: string, info: TokenInfo) => void;
}

function CreateTokenModal({ open, onClose, agent, catalog, onIssued }: CreateTokenModalProps) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'delegated' | 'standalone'>('delegated');
  const [scopes, setScopes] = useState<string[]>([]);
  const [expiresInDays, setExpiresInDays] = useState('30');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const isAdmin = user?.role === 'admin';

  useEffect(() => {
    if (!open) return;
    setError('');
    setName('');
    setKind('delegated');
    setScopes([]);
    setExpiresInDays('30');
  }, [open, agent?.id]);

  function toggleScope(scope: string) {
    setScopes((current) =>
      current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope],
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!agent) return;
    if (!name.trim()) {
      setError('请填写令牌名称。');
      return;
    }
    if (scopes.length === 0) {
      setError('请至少选择一个权限范围。');
      return;
    }
    const days = Number(expiresInDays);
    if (!Number.isFinite(days) || days < 0 || !Number.isInteger(days)) {
      setError('有效天数需要是大于等于 0 的整数。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const response = await api.post<{ token: string; info: TokenInfo }>(`/agents/${agent.id}/tokens`, {
        name: name.trim(),
        scopes,
        kind,
        expiresInDays: days,
      });
      void queryClient.invalidateQueries({ queryKey: ['tokens'] });
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
      onClose();
      onIssued(response.token, response.info);
    } catch (createError) {
      setError(createError instanceof ApiError ? createError.message : '创建令牌失败，请稍后重试。');
    } finally {
      setSaving(false);
    }
  }

  const scopeOptions = catalog?.scopes || [];

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title={`为 ${agent?.displayName || 'Agent'} 创建令牌`}
      size="md"
      footer={
        <>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="create-token-form" loading={saving}>
            生成令牌
          </Button>
        </>
      }
    >
      <form id="create-token-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <FormField label="令牌名称" htmlFor="token-name" required hint="用于区分不同用途，例如「工作站自动化」。">
          <input
            id="token-name"
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            placeholder="例如：工作站自动化"
            autoFocus
            disabled={saving}
          />
        </FormField>
        <div className="form-row two-cols">
          <FormField label="令牌类型" htmlFor="token-kind" hint="delegated 代表你操作；standalone 以 Agent 自身身份操作。">
            <select
              id="token-kind"
              className="select"
              value={kind}
              onChange={(event) => setKind(event.target.value as 'delegated' | 'standalone')}
              disabled={saving}
            >
              <option value="delegated">delegated（代表创建者）</option>
              <option value="standalone">standalone（Agent 独立身份）</option>
            </select>
          </FormField>
          <FormField label="有效天数" htmlFor="token-expires" hint="0 表示永不过期；默认 30 天。">
            <input
              id="token-expires"
              className="input"
              type="number"
              min={0}
              step={1}
              value={expiresInDays}
              onChange={(event) => setExpiresInDays(event.target.value)}
              disabled={saving}
            />
          </FormField>
        </div>
        <FormField label="权限范围" required>
          {scopeOptions.length === 0 ? (
            <p className="form-note">正在读取可用权限范围…</p>
          ) : (
            <div className="scope-checklist">
              {scopeOptions.map((scope) => {
                const adminOnly = scope.scope.startsWith('settings:') || scope.scope === 'admin:users';
                const disabled = saving || (adminOnly && !isAdmin);
                return (
                  <label className={cx('scope-check-row', disabled && 'is-disabled')} key={scope.scope}>
                    <input
                      type="checkbox"
                      checked={scopes.includes(scope.scope)}
                      onChange={() => toggleScope(scope.scope)}
                      disabled={disabled}
                    />
                    <span className="scope-check-copy">
                      <code>{scope.scope}</code>
                      <small>
                        {scope.description}
                        {adminOnly && !isAdmin ? '（仅管理员可授予）' : ''}
                      </small>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </FormField>
        <p className="form-note">令牌密钥只会显示一次，创建后请立即妥善保存。</p>
      </form>
    </Modal>
  );
}

interface TokenResultModalProps {
  open: boolean;
  onClose: () => void;
  token: string;
  info: TokenInfo | null;
}

function TokenResultModal({ open, onClose, token, info }: TokenResultModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="令牌已生成"
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            关闭
          </Button>
          <Button
            variant="primary"
            icon={<Icon name="copy" size={15} />}
            onClick={() => void copyWithToast(token, '令牌')}
          >
            复制令牌
          </Button>
        </>
      }
    >
      <div className="token-result">
        <div className="form-note">
          请立即复制并妥善保管。关闭这个窗口后将无法再次查看完整令牌。
        </div>
        <code className="token-secret">{token}</code>
        {info && (
          <dl className="token-result-meta">
            <div>
              <dt>名称</dt>
              <dd>{info.name}</dd>
            </div>
            <div>
              <dt>类型</dt>
              <dd>{info.kind === 'delegated' ? 'delegated（代表创建者）' : 'standalone（Agent 独立身份）'}</dd>
            </div>
            <div>
              <dt>有效期</dt>
              <dd>{info.expiresAt ? formatDateTime(info.expiresAt) : '永不过期'}</dd>
            </div>
          </dl>
        )}
      </div>
    </Modal>
  );
}

export function AgentsPage() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const confirm = useConfirm();
  const [tab, setTab] = useState<Tab>('agents');
  const [search, setSearch] = useState('');
  const [detailAgent, setDetailAgent] = useState<AgentAccount | null>(null);
  const [agentModalOpen, setAgentModalOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<AgentAccount | null>(null);
  const [tokenAgent, setTokenAgent] = useState<AgentAccount | null>(null);
  const [issued, setIssued] = useState<{ token: string; info: TokenInfo } | null>(null);
  const [resultOpen, setResultOpen] = useState(false);
  const [revokingId, setRevokingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const agentsQuery = useQuery<ListResponse<AgentAccount>>({
    queryKey: ['agents'],
    queryFn: () => api.get<ListResponse<AgentAccount>>('/agents', { silent: true }),
    staleTime: 15 * 1000,
  });

  const tokensQuery = useQuery<ListResponse<TokenInfo>>({
    queryKey: ['tokens'],
    queryFn: () => api.get<ListResponse<TokenInfo>>('/tokens', { silent: true }),
    staleTime: 15 * 1000,
  });

  const catalogQuery = useQuery<AgentCatalog>({
    queryKey: ['agent', 'catalog'],
    queryFn: () => api.get<AgentCatalog>('/agent/catalog', { silent: true }),
    staleTime: 60 * 1000,
  });

  const agents = agentsQuery.data?.items || [];
  const tokens = tokensQuery.data?.items || [];
  const catalog = catalogQuery.data;
  const catalogError = catalogQuery.isError;

  const filteredAgents = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return agents;
    return agents.filter((agent) =>
      [agent.displayName, agent.username, agent.description || ''].some((value) =>
        value.toLowerCase().includes(keyword),
      ),
    );
  }, [agents, search]);

  useEffect(() => {
    if (!detailAgent) return;
    const latest = agents.find((agent) => agent.id === detailAgent.id);
    if (!latest) {
      setDetailAgent(null);
    } else if (latest !== detailAgent) {
      setDetailAgent(latest);
    }
  }, [agents, detailAgent]);

  async function deleteAgent(agent: AgentAccount) {
    const confirmed = await confirm({
      title: '删除 Agent',
      message: `确认删除 Agent「${agent.displayName || agent.username}」？删除后该机器人账号会被注销并从列表中隐藏，所有令牌也会被撤销。`,
      confirmText: '删除 Agent',
      danger: true,
    });
    if (!confirmed) return;
    setDeletingId(agent.id);
    try {
      await api.delete(`/agents/${agent.id}`);
      toast('机器人已删除', 'success');
      if (detailAgent?.id === agent.id) setDetailAgent(null);
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
      void queryClient.invalidateQueries({ queryKey: ['tokens'] });
    } catch (deleteError) {
      toast(deleteError instanceof ApiError ? deleteError.message : '删除失败，请稍后重试。', 'error');
    } finally {
      setDeletingId(null);
    }
  }

  async function revokeToken(token: TokenInfo) {
    const confirmed = await confirm({
      title: '撤销令牌',
      message: `确认撤销令牌「${token.name}」？使用该令牌的 Agent 将立即失去访问权限。`,
      confirmText: '撤销令牌',
      danger: true,
    });
    if (!confirmed) return;
    setRevokingId(token.id);
    try {
      await api.delete(`/tokens/${token.id}`);
      toast('令牌已撤销', 'success');
      void queryClient.invalidateQueries({ queryKey: ['tokens'] });
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
    } catch (revokeError) {
      toast(revokeError instanceof ApiError ? revokeError.message : '撤销失败，请稍后重试。', 'error');
    } finally {
      setRevokingId(null);
    }
  }

  const queryError =
    tab === 'agents' ? agentsQuery.error : tab === 'tokens' ? tokensQuery.error : catalogQuery.error;

  const catalogScopes = useMemo(() => catalog?.scopes || [], [catalog]);

  return (
    <div className="page agents-page">
      <div className="page-heading">
        <div>
          <h1>机器人</h1>
          <p>创建机器人身份、配置权限与令牌，通过 MCP 或 OpenAPI 让自动化接入协作空间。</p>
        </div>
        {tab === 'agents' && (
          <Button
            variant="primary"
            icon={<Icon name="plus" size={16} />}
            onClick={() => {
              setEditingAgent(null);
              setAgentModalOpen(true);
            }}
          >
            创建机器人
          </Button>
        )}
      </div>

      <div className="page-toolbar agents-toolbar">
        <Segmented<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'agents', label: '机器人', count: agents.length || undefined },
            { value: 'tokens', label: '令牌', count: tokens.length || undefined },
            { value: 'catalog', label: '接入目录' },
          ]}
        />
        {tab === 'agents' && (
          <div className="admin-search-box">
            <Icon name="search" size={15} />
            <input
              className="input input-with-icon"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索名称、用户名或描述"
              aria-label="搜索机器人"
            />
          </div>
        )}
      </div>

      {tab === 'agents' && (
        <section className="panel agents-panel">
          {agentsQuery.isLoading ? (
            <LoadingState label="正在加载 Agent…" />
          ) : agentsQuery.isError ? (
            <ErrorState error={agentsQuery.error} onRetry={() => void agentsQuery.refetch()} />
          ) : agents.length === 0 ? (
            <EmptyState
              icon="bot"
              title="还没有机器人"
              description="创建一个机器人，为它生成令牌，然后通过 MCP 或 OpenAPI 接入。"
              action={
                <Button
                  variant="primary"
                  icon={<Icon name="plus" size={16} />}
                  onClick={() => {
                    setEditingAgent(null);
                    setAgentModalOpen(true);
                  }}
                >
                  创建机器人
                </Button>
              }
            />
          ) : filteredAgents.length === 0 ? (
            <EmptyState compact icon="search" title="没有匹配的机器人" description="换一个关键词试试。" />
          ) : (
            <div className="agent-grid">
              {filteredAgents.map((agent) => {
                const agentTokens = tokens.filter((token) => token.agentId === agent.id);
                const agentKind = agentTokens.some((token) => token.kind === 'standalone')
                  ? 'standalone'
                  : agentTokens.length > 0
                    ? 'delegated'
                    : '未配置令牌';
                return (
                <article className="agent-card" key={agent.id}>
                  <div className="agent-card-head">
                    <Avatar name={agent.displayName || agent.username} src={agent.avatar} size={44} square />
                    <div className="agent-card-title">
                      <h3>{agent.displayName || agent.username}</h3>
                      <p>@{agent.username}</p>
                    </div>
                    <span className="tag tag-agent">机器人</span>
                  </div>
                  <p className="agent-card-description">{agent.description || '这个机器人还没有填写简介。'}</p>
                  <div className="agent-card-meta">
                    <span><Icon name="key" size={14} /> {agent.tokenCount} 个令牌</span>
                    <span><Icon name="clock" size={14} /> {formatDateTime(agent.createdAt)}</span>
                    <span>类型：{agentKind}</span>
                    {user?.role === 'admin' && (
                      <span>
                        所有者：{agent.ownerName || `用户 #${agent.ownerId}`}
                        {agent.ownerUsername ? ` (@${agent.ownerUsername})` : ''}
                      </span>
                    )}
                  </div>
                  <div className="agent-card-actions">
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<Icon name="info" size={14} />}
                      onClick={() => setDetailAgent(agent)}
                    >
                      详情
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<Icon name="key" size={14} />}
                      onClick={() => setTokenAgent(agent)}
                    >
                      创建令牌
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<Icon name="edit" size={14} />}
                      onClick={() => {
                        setEditingAgent(agent);
                        setAgentModalOpen(true);
                      }}
                    >
                      编辑
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-danger"
                      loading={deletingId === agent.id}
                      icon={<Icon name="trash" size={14} />}
                      onClick={() => void deleteAgent(agent)}
                    >
                      删除
                    </Button>
                  </div>
                </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {tab === 'tokens' && (
        <section className="panel tokens-panel">
          {tokensQuery.isLoading ? (
            <LoadingState label="正在加载令牌…" />
          ) : tokensQuery.isError ? (
            <ErrorState error={tokensQuery.error} onRetry={() => void tokensQuery.refetch()} />
          ) : tokens.length === 0 ? (
            <EmptyState
              icon="key"
              title="还没有令牌"
              description="先在 Agent 页面创建一个 Agent，再为它生成访问令牌。"
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table token-table">
                <thead>
                  <tr>
                    <th>名称</th>
                    <th>Agent</th>
                    <th>类型</th>
                    <th>权限</th>
                    <th>最近使用</th>
                    <th>到期时间</th>
                    <th aria-label="操作" />
                  </tr>
                </thead>
                <tbody>
                  {tokens.map((token) => (
                    <tr key={token.id}>
                      <td>
                        <strong>{token.name}</strong>
                      </td>
                      <td>{token.agentName}</td>
                      <td>
                        <span className="tag">{token.kind === 'delegated' ? 'delegated' : 'standalone'}</span>
                      </td>
                      <td>
                        <code className="scope-inline">{token.scopes.join(' ')}</code>
                      </td>
                      <td>{token.lastUsedAt ? relativeTime(token.lastUsedAt) : '从未使用'}</td>
                      <td>{token.expiresAt ? formatDateTime(token.expiresAt) : '永不过期'}</td>
                      <td>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-danger"
                          loading={revokingId === token.id}
                          onClick={() => void revokeToken(token)}
                        >
                          撤销
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'catalog' && (
        <section className="agent-catalog">
          {catalogQuery.isLoading ? (
            <LoadingState label="正在读取接入目录…" />
          ) : catalogError || !catalog ? (
            <ErrorState error={queryError} onRetry={() => void catalogQuery.refetch()} />
          ) : (
            <>
              <div className="panel catalog-endpoint-card">
                <div className="section-heading">
                  <h2>接入地址</h2>
                  <span className="tag">v{catalog.version}</span>
                </div>
                <p className="muted-text">
                  在支持 Streamable HTTP MCP 的客户端中添加服务地址；调用时使用 Agent 令牌作为 Bearer Token。{catalog.name} 的能力目录如下。
                </p>
                <div className="endpoint-list">
                  <div className="endpoint-row">
                    <span className="endpoint-label">MCP</span>
                    <code className="endpoint-url">{resolveCatalogUrl(catalog.mcpUrl)}</code>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<Icon name="copy" size={14} />}
                      onClick={() => void copyWithToast(resolveCatalogUrl(catalog.mcpUrl), 'MCP 地址')}
                    >
                      复制
                    </Button>
                  </div>
                  <div className="endpoint-row">
                    <span className="endpoint-label">OpenAPI</span>
                    <code className="endpoint-url">{resolveCatalogUrl(catalog.openapiUrl)}</code>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<Icon name="copy" size={14} />}
                      onClick={() => void copyWithToast(resolveCatalogUrl(catalog.openapiUrl), 'OpenAPI 地址')}
                    >
                      复制
                    </Button>
                  </div>
                </div>
              </div>

              <div className="catalog-grid">
                <div className="panel catalog-list-card">
                  <div className="section-heading">
                    <h2>可用权限</h2>
                    <span className="count-chip">{catalogScopes.length}</span>
                  </div>
                  <ul className="catalog-items">
                    {catalogScopes.map((scope) => (
                      <li key={scope.scope}>
                        <code>{scope.scope}</code>
                        <span>{scope.description}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="panel catalog-list-card">
                  <div className="section-heading">
                    <h2>可用工具</h2>
                    <span className="count-chip">{catalog.tools.length}</span>
                  </div>
                  <ul className="catalog-items">
                    {catalog.tools.map((tool) => (
                      <li key={tool.name}>
                        <strong>{tool.name}</strong>
                        <code>{tool.scope}</code>
                        <span>{tool.description}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      <AgentFormModal open={agentModalOpen} onClose={() => setAgentModalOpen(false)} agent={editingAgent} />
      <CreateTokenModal
        open={Boolean(tokenAgent)}
        agent={tokenAgent}
        catalog={catalog}
        onClose={() => setTokenAgent(null)}
        onIssued={(token, info) => {
          setIssued({ token, info });
          setResultOpen(true);
        }}
      />
      <TokenResultModal
        open={resultOpen && Boolean(issued)}
        onClose={() => setResultOpen(false)}
        token={issued?.token || ''}
        info={issued?.info || null}
      />
      <Drawer
        open={Boolean(detailAgent)}
        onClose={() => setDetailAgent(null)}
        title={detailAgent ? `机器人 · ${detailAgent.displayName || detailAgent.username}` : '机器人'}
        width={520}
      >
        {detailAgent && (
          <div className="agent-detail">
            <div className="agent-detail-head">
              <Avatar name={detailAgent.displayName || detailAgent.username} src={detailAgent.avatar} size={56} square />
              <div>
                <h3>{detailAgent.displayName || detailAgent.username}</h3>
                <p>@{detailAgent.username}</p>
              </div>
            </div>
            <p className="agent-detail-description">{detailAgent.description || '这个机器人还没有填写简介。'}</p>
            <dl className="agent-detail-meta">
              <div><dt>创建时间</dt><dd>{formatDateTime(detailAgent.createdAt)}</dd></div>
              <div><dt>令牌数量</dt><dd>{detailAgent.tokenCount}</dd></div>
              {user?.role === 'admin' && (
                <div>
                  <dt>所有者</dt>
                  <dd>{detailAgent.ownerName || `用户 #${detailAgent.ownerId}`}{detailAgent.ownerUsername ? ` (@${detailAgent.ownerUsername})` : ''}</dd>
                </div>
              )}
            </dl>
            <div className="agent-card-actions">
              <Button
                variant="secondary"
                size="sm"
                icon={<Icon name="edit" size={14} />}
                onClick={() => {
                  setEditingAgent(detailAgent);
                  setAgentModalOpen(true);
                }}
              >
                修改名称与简介
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon={<Icon name="key" size={14} />}
                onClick={() => setTokenAgent(detailAgent)}
              >
                创建令牌 / 修改权限
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-danger"
                icon={<Icon name="trash" size={14} />}
                loading={deletingId === detailAgent.id}
                onClick={() => void deleteAgent(detailAgent)}
              >
                删除机器人
              </Button>
            </div>
            <div className="section-heading">
              <h3>令牌与权限</h3>
            </div>
            {tokens.filter((token) => token.agentId === detailAgent.id).length === 0 ? (
              <p className="muted-text">还没有令牌。创建令牌时可勾选权限范围。</p>
            ) : (
              <ul className="agent-detail-tokens">
                {tokens.filter((token) => token.agentId === detailAgent.id).map((token) => (
                  <li key={token.id}>
                    <div>
                      <strong>{token.name}</strong>
                      <span>{token.kind === 'delegated' ? 'delegated' : 'standalone'}</span>
                      <code className="scope-inline">{token.scopes.join(' ')}</code>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-danger"
                      loading={revokingId === token.id}
                      onClick={() => void revokeToken(token)}
                    >
                      撤销
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
