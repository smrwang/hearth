import { useDeferredValue, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AdminEmailSettings,
  AdminInvite,
  AdminStats,
  Announcement,
  AuditEntry,
  EmbedInfo,
  EmbedSnippet,
  Instance,
  ListResponse,
  RegistrationRequest,
  Release,
  ReleaseAsset,
  User,
} from '../types';
import { api, ApiError, appUrl, queryString } from '../lib/api';
import { copyToClipboard } from '../lib/clipboard';
import {
  cx,
  formatDateTime,
  platformLabels,
  registrationModeLabel,
  relativeTime,
  userRoleLabels,
} from '../lib/format';
import { toast } from '../lib/toast';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { useConfirm } from '../components/ConfirmProvider';
import { FormField, Segmented, Switch } from '../components/FormField';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { EmptyState, ErrorState, LoadingState } from '../components/States';

type AdminTab = 'overview' | 'users' | 'requests' | 'invites' | 'content' | 'settings' | 'audit';
type AdminRole = 'user' | 'moderator' | 'admin' | 'guest';
type AdminUserStatus = 'active' | 'disabled';

const REGISTRATION_MODES = ['open', 'invite', 'approval', 'closed'] as const;
const RELEASE_PLATFORMS = ['web', 'windows', 'linux', 'android', 'harmonyos', 'server', 'source'];

async function copyText(value: string, label: string) {
  const ok = await copyToClipboard(value);
  toast(ok ? `${label}已复制` : '复制失败，请手动选择文本复制。', ok ? 'success' : 'error');
}

function AdminOverview({ onOpenRequests }: { onOpenRequests: () => void }) {
  const queryClient = useQueryClient();
  const { status: socketStatus } = useSocket();
  const [qrInvite, setQrInvite] = useState(false);
  const [qrVersion, setQrVersion] = useState(() => Date.now());

  const statsQuery = useQuery<AdminStats>({
    queryKey: ['admin', 'stats'],
    queryFn: () => api.get<AdminStats>('/admin/stats', { silent: true }),
    staleTime: 15 * 1000,
    refetchInterval: 15 * 1000,
  });

  const settingsQuery = useQuery<Instance>({
    queryKey: ['admin', 'settings'],
    queryFn: () => api.get<Instance>('/admin/settings', { silent: true }),
    staleTime: 30 * 1000,
  });

  const snippetQuery = useQuery<EmbedSnippet>({
    queryKey: ['admin', 'embed', 'snippet'],
    queryFn: () => api.get<EmbedSnippet>('/admin/embed/snippet', { silent: true }),
    staleTime: 30 * 1000,
  });

  const embedInfoQuery = useQuery<EmbedInfo>({
    queryKey: ['embed', 'info', qrInvite ? 1 : 0],
    queryFn: () =>
      api.get<EmbedInfo>(`/embed/info${queryString({ invite: qrInvite ? 1 : 0 })}`, {
        silent: true,
        auth: false,
      }),
    enabled: qrInvite,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (socketStatus === 'open') {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
    }
  }, [queryClient, socketStatus]);

  const stats = statsQuery.data;
  const settings = settingsQuery.data;
  const snippet = snippetQuery.data;
  const embedInviteEnabled = Boolean(settings?.embedInviteEnabled);
  const qrUrl = appUrl(
    `api/v1/embed/qr.png${queryString({ invite: qrInvite ? 1 : 0, v: qrVersion })}`,
  );

  useEffect(() => {
    if (!qrInvite || !embedInviteEnabled) return;
    const timer = window.setInterval(() => {
      void embedInfoQuery.refetch().finally(() => setQrVersion(Date.now()));
    }, 25000);
    return () => window.clearInterval(timer);
  }, [qrInvite, embedInviteEnabled, embedInfoQuery.refetch]);

  function refreshQr() {
    if (qrInvite) {
      void embedInfoQuery.refetch().finally(() => setQrVersion(Date.now()));
      return;
    }
    setQrVersion(Date.now());
  }

  return (
    <div className="admin-overview">
      <section className="panel">
        <div className="section-heading">
          <h2>实例概览</h2>
          {settings && <span className="tag">{settings.version}</span>}
        </div>
        {statsQuery.isLoading ? (
          <LoadingState compact label="正在加载统计…" />
        ) : statsQuery.isError || !stats ? (
          <ErrorState error={statsQuery.error} compact onRetry={() => void statsQuery.refetch()} />
        ) : (
          <div className="admin-stat-grid">
            <button type="button" className="admin-stat-card admin-stat-action" onClick={onOpenRequests}>
              <span><Icon name="clock" size={16} /> 待审核注册</span>
              <strong>{stats.pendingRegistrations ?? 0}</strong>
            </button>
            <div className="admin-stat-card">
              <span><Icon name="feedback" size={16} /> 近 7 天反馈</span>
              <strong>{stats.weekFeedback ?? 0}</strong>
            </div>
            <div className="admin-stat-card">
              <span><Icon name="bell" size={16} /> 未读公告</span>
              <strong>{stats.unreadAnnouncements ?? 0}</strong>
            </div>
            <div className="admin-stat-card">
              <span><Icon name="users" size={16} /> 用户</span>
              <strong>{stats.users}</strong>
            </div>
            <div className="admin-stat-card">
              <span><Icon name="bot" size={16} /> Agent</span>
              <strong>{stats.agents}</strong>
            </div>
            <div className="admin-stat-card">
              <span><Icon name="users" size={16} /> 群聊</span>
              <strong>{stats.groups}</strong>
            </div>
            <div className="admin-stat-card">
              <span><Icon name="projects" size={16} /> 项目</span>
              <strong>{stats.projects}</strong>
            </div>
            <div className="admin-stat-card">
              <span><Icon name="feedback" size={16} /> 反馈</span>
              <strong>{stats.feedback}</strong>
            </div>
            <div className="admin-stat-card">
              <span><Icon name="chat" size={16} /> 消息</span>
              <strong>{stats.messages}</strong>
            </div>
            <div className="admin-stat-card is-online">
              <span><Icon name="globe" size={16} /> 当前在线</span>
              <strong>{stats.online}</strong>
            </div>
          </div>
        )}
      </section>

      <div className="admin-overview-grid">
        <section className="panel embed-card">
          <div className="section-heading">
            <h2>嵌入连接页</h2>
            <Icon name="qr" size={18} />
          </div>
          <p className="muted-text">
            将 Hearth 的连接入口嵌入官网或登录页。访客可扫码在客户端的 Hearth Connect 中打开当前实例。
          </p>

          {snippetQuery.isLoading ? (
            <LoadingState compact label="正在生成嵌入代码…" />
          ) : snippetQuery.isError || !snippet ? (
            <ErrorState error={snippetQuery.error} compact onRetry={() => void snippetQuery.refetch()} />
          ) : (
            <>
              <div className="embed-snippet-row">
                <code>{snippet.url}</code>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Icon name="copy" size={14} />}
                  onClick={() => void copyText(snippet.url, '连接页地址')}
                >
                  复制
                </Button>
              </div>
              <FormField label="iframe 嵌入代码" htmlFor="embed-snippet-code">
                <textarea
                  id="embed-snippet-code"
                  className="textarea embed-snippet-code"
                  readOnly
                  rows={3}
                  value={snippet.snippet}
                  onClick={(event) => event.currentTarget.select()}
                />
              </FormField>
              <div className="inline-actions">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Icon name="copy" size={14} />}
                  onClick={() => void copyText(snippet.snippet, '嵌入代码')}
                >
                  复制嵌入代码
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Icon name="refresh" size={14} />}
                  onClick={() => void queryClient.invalidateQueries({ queryKey: ['admin', 'embed', 'snippet'] })}
                >
                  刷新
                </Button>
              </div>
            </>
          )}
        </section>

        <section className="panel embed-qr-card">
          <div className="section-heading">
            <h2>扫码连接</h2>
            <Icon name="qr" size={18} />
          </div>
          <div className="embed-qr-preview">
            <img src={qrUrl} alt="Hearth 扫码连接 / 注册二维码" className="embed-qr-image" />
          </div>
          <p className="form-note">
            手机相机或 Hearth App 均可扫描。二维码指向网页地址
            {qrInvite ? '，邀请码会随链接自动带入注册页' : '，邀请码可在下方开启'}。
          </p>
          <Switch
            checked={qrInvite && embedInviteEnabled}
            onChange={(value) => {
              setQrInvite(value);
              setQrVersion(Date.now());
            }}
            label="二维码包含邀请码"
            description={
              embedInviteEnabled
                ? '邀请码有效期为 120 秒，仅可使用一次。'
                : '可在「站点设置」中开启嵌入邀请码。'
            }
            disabled={!embedInviteEnabled}
          />
          {qrInvite && (
            <p className="form-note">
              {embedInfoQuery.isLoading
                ? '正在生成一次性邀请码…'
                : embedInfoQuery.isError
                  ? '二维码已生成，但邀请码信息读取失败。'
                  : embedInfoQuery.data?.inviteExpiresAt
                    ? `邀请码将在 ${relativeTime(embedInfoQuery.data.inviteExpiresAt)} 过期。`
                    : '二维码内含当前一次性邀请码。'}
            </p>
          )}
          <div className="inline-actions">
            <Button variant="secondary" size="sm" icon={<Icon name="refresh" size={14} />} onClick={refreshQr}>
              刷新二维码
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon={<Icon name="copy" size={14} />}
              onClick={() => void copyText(embedInfoQuery.data?.webUrl || appUrl(''), '邀请链接')}
            >
              复制邀请链接
            </Button>
          </div>
        </section>
      </div>

      <section className="panel">
        <div className="section-heading">
          <h2>上线与引导</h2>
          <Icon name="sparkles" size={18} />
        </div>
        <p className="muted-text">
          查看 Cloudflare Tunnel + 自有域名的上线步骤。服务器初始化向导只会在首次部署时出现一次。
        </p>
        <div className="inline-actions">
          <Link to="/guide/cloudflare" className="btn btn-ghost btn-sm">
            <Icon name="globe" size={15} />
            <span className="btn-label">Cloudflare 域名接入指南</span>
          </Link>
        </div>
      </section>
    </div>
  );
}

function AdminSettingsTab({ instance }: { instance: Instance }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(instance.name || '');
  const [description, setDescription] = useState(instance.description || '');
  const [logo, setLogo] = useState(instance.logo || '');
  const [registration, setRegistration] = useState(instance.registration);
  const [inviteRequired, setInviteRequired] = useState(Boolean(instance.inviteRequired));
  const [embedInviteEnabled, setEmbedInviteEnabled] = useState(Boolean(instance.embedInviteEnabled));
  const [embedAllowOrigins, setEmbedAllowOrigins] = useState(
    Array.isArray(instance.embedAllowOrigins)
      ? instance.embedAllowOrigins.join(', ')
      : instance.embedAllowOrigins || '',
  );
  const [feedbackTemplate, setFeedbackTemplate] = useState((instance.feedbackTemplate || []).join('\n'));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('请填写站点名称。');
      return;
    }
    setSaving(true);
    try {
      const updated = await api.patch<Instance>('/admin/settings', {
        name: name.trim(),
        description: description.trim(),
        logo: logo.trim(),
        registration,
        inviteRequired,
        embedInviteEnabled,
        embedAllowOrigins: embedAllowOrigins.trim(),
        feedbackTemplate: feedbackTemplate.split('\n').map((line) => line.trim()).filter(Boolean),
      });
      queryClient.setQueryData(['admin', 'settings'], updated);
      void queryClient.invalidateQueries({ queryKey: ['instance'] });
      toast('站点设置已保存', 'success');
    } catch (saveError) {
      setError(saveError instanceof ApiError ? saveError.message : '保存失败，请稍后重试。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
    <form className="panel admin-settings-form" onSubmit={handleSubmit} noValidate>
      <div className="section-heading">
        <h2>站点设置</h2>
        <span className="muted-text">当前版本 {instance.version}</span>
      </div>
      {error && (
        <div className="form-error-banner" role="alert">
          <Icon name="alert" size={17} />
          <span>{error}</span>
        </div>
      )}
      <div className="form-row two-cols">
        <FormField label="站点名称" htmlFor="admin-settings-name" required>
          <input
            id="admin-settings-name"
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            disabled={saving}
          />
        </FormField>
        <FormField label="Logo 地址" htmlFor="admin-settings-logo" hint="可填写图片 URL；留空使用默认识别。">
          <input
            id="admin-settings-logo"
            className="input"
            value={logo}
            onChange={(event) => setLogo(event.target.value)}
            placeholder="https://…"
            disabled={saving}
          />
        </FormField>
      </div>
      <FormField label="站点简介" htmlFor="admin-settings-description">
        <textarea
          id="admin-settings-description"
          className="textarea"
          rows={3}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          disabled={saving}
        />
      </FormField>
      <FormField label="反馈提交模板" htmlFor="admin-settings-feedback-template" hint="每行一个输入项，例如：版本 / 环境 / 复现步骤。最多 12 项。">
        <textarea
          id="admin-settings-feedback-template"
          className="textarea"
          rows={4}
          value={feedbackTemplate}
          onChange={(event) => setFeedbackTemplate(event.target.value)}
          placeholder={'版本\n环境\n复现步骤'}
          disabled={saving}
        />
      </FormField>
      <div className="form-row two-cols">
        <FormField label="注册模式" htmlFor="admin-settings-registration">
          <select
            id="admin-settings-registration"
            className="select"
            value={registration}
            onChange={(event) => setRegistration(event.target.value as Instance['registration'])}
            disabled={saving}
          >
            {REGISTRATION_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {registrationModeLabel(mode)}
              </option>
            ))}
          </select>
        </FormField>
        <FormField
          label="允许嵌入的来源"
          htmlFor="admin-settings-origins"
          hint="逗号分隔的来源，例如 https://example.com, https://app.example.com；* 允许全部。"
        >
          <input
            id="admin-settings-origins"
            className="input"
            value={embedAllowOrigins}
            onChange={(event) => setEmbedAllowOrigins(event.target.value)}
            placeholder="*"
            disabled={saving}
          />
        </FormField>
      </div>
      <div className="switch-group">
        <Switch
          checked={inviteRequired}
          onChange={setInviteRequired}
          label="邀请码必填"
          description="关闭后，用户可以不填邀请码直接注册。"
          disabled={saving}
        />
        <Switch
          checked={embedInviteEnabled}
          onChange={setEmbedInviteEnabled}
          label="嵌入邀请码"
          description="允许嵌入页和二维码携带 15 分钟内有效的一次性邀请码。"
          disabled={saving}
        />
      </div>
      <div className="form-actions">
        <Button variant="primary" type="submit" loading={saving}>
          保存站点设置
        </Button>
      </div>
    </form>
    <AdminEmailSettingsPanel />
  </>
  );
}

function AdminEmailSettingsPanel() {
  const queryClient = useQueryClient();
  const settingsQuery = useQuery<AdminEmailSettings>({
    queryKey: ['admin', 'email-settings'],
    queryFn: () => api.get<AdminEmailSettings>('/admin/email-settings', { silent: true }),
    staleTime: 10 * 1000,
  });
  const [emailRequired, setEmailRequired] = useState(false);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('465');
  const [smtpTls, setSmtpTls] = useState('ssl');
  const [smtpFrom, setSmtpFrom] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const data = settingsQuery.data;
    if (!data) return;
    setEmailRequired(Boolean(data.emailRequired));
    setSmtpUser(data.smtp?.user || '');
    setSmtpHost(data.smtp?.host || '');
    setSmtpPort(data.smtp?.port || '465');
    setSmtpTls(data.smtp?.tls || 'ssl');
    setSmtpFrom(data.smtp?.from || '');
    setSmtpPassword('');
    setError('');
  }, [settingsQuery.data]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      const data = settingsQuery.data;
      const payload: Record<string, unknown> = { emailRequired };
      const shouldSendSMTP = Boolean(
        smtpUser.trim() || smtpHost.trim() || smtpPassword.trim() || smtpFrom.trim() || data?.smtp.passwordSet,
      );
      if (shouldSendSMTP) {
        payload.smtp = {
          user: smtpUser.trim(),
          host: smtpHost.trim(),
          port: smtpPort.trim(),
          tls: smtpTls,
          from: smtpFrom.trim() || smtpUser.trim(),
          ...(smtpPassword.trim() ? { password: smtpPassword } : {}),
        };
      }
      const updated = await api.patch<AdminEmailSettings>('/admin/email-settings', payload);
      queryClient.setQueryData(['admin', 'email-settings'], updated);
      void queryClient.invalidateQueries({ queryKey: ['instance'] });
      setSmtpPassword('');
      toast('邮箱设置已保存', 'success');
    } catch (saveError) {
      setError(saveError instanceof ApiError ? saveError.message : '保存邮箱设置失败，请稍后重试。');
    } finally {
      setSaving(false);
    }
  }

  if (settingsQuery.isLoading) {
    return (
      <section className="panel">
        <div className="section-heading"><h2>邮箱验证与发信</h2></div>
        <LoadingState label="正在读取邮箱设置…" />
      </section>
    );
  }
  if (settingsQuery.isError || !settingsQuery.data) {
    return (
      <section className="panel">
        <div className="section-heading"><h2>邮箱验证与发信</h2></div>
        <ErrorState error={settingsQuery.error} onRetry={() => void settingsQuery.refetch()} />
      </section>
    );
  }
  const data = settingsQuery.data;
  return (
    <form className="panel admin-settings-form" onSubmit={handleSubmit} noValidate>
      <div className="section-heading">
        <h2>邮箱验证与发信</h2>
        <span className="muted-text">{data.ready ? '邮箱服务已就绪' : '邮箱服务未配置或未就绪'}</span>
      </div>
      <div className="switch-group">
        <Switch
          checked={emailRequired}
          onChange={setEmailRequired}
          label="注册必须验证邮箱"
          description="开启后新用户注册必须填写邮箱并输入验证码；关闭后邮箱可选。找回密码仍使用该邮箱配置。"
          disabled={saving}
        />
      </div>
      {error && (
        <div className="form-error-banner" role="alert">
          <Icon name="alert" size={17} />
          <span>{error}</span>
        </div>
      )}
      <div className="form-row two-cols">
        <FormField
          label="发信邮箱"
          htmlFor="admin-smtp-user"
          hint="在邮箱服务中开启 SMTP 的邮箱账号，例如 name@163.com。"
        >
          <input
            id="admin-smtp-user"
            className="input"
            type="email"
            value={smtpUser}
            onChange={(event) => setSmtpUser(event.target.value)}
            placeholder="name@163.com"
            autoComplete="off"
            disabled={saving}
          />
        </FormField>
        <FormField
          label="邮箱授权码 / 密码"
          htmlFor="admin-smtp-password"
          hint={data.smtp.passwordSet ? '已保存。留空表示不修改；填写新值会覆盖。' : '在邮箱服务后台获取的 SMTP 授权码或密码。'}
        >
          <input
            id="admin-smtp-password"
            className="input"
            type="password"
            value={smtpPassword}
            onChange={(event) => setSmtpPassword(event.target.value)}
            placeholder={data.smtp.passwordSet ? '已保存，留空不修改' : '输入 SMTP 授权码 / 密码'}
            autoComplete="new-password"
            disabled={saving}
          />
        </FormField>
      </div>
      <details className="admin-details">
        <summary>高级 SMTP 设置</summary>
        <div className="form-row two-cols">
          <FormField
            label="SMTP 服务器"
            htmlFor="admin-smtp-host"
            hint="留空会按发信邮箱域名推断，例如 smtp.163.com。"
          >
            <input
              id="admin-smtp-host"
              className="input"
              value={smtpHost}
              onChange={(event) => setSmtpHost(event.target.value)}
              placeholder="smtp.163.com"
              autoComplete="off"
              disabled={saving}
            />
          </FormField>
          <FormField label="端口" htmlFor="admin-smtp-port">
            <input
              id="admin-smtp-port"
              className="input"
              inputMode="numeric"
              value={smtpPort}
              onChange={(event) => setSmtpPort(event.target.value.replace(/\D/g, '').slice(0, 5))}
              placeholder="465"
              autoComplete="off"
              disabled={saving}
            />
          </FormField>
        </div>
        <FormField label="加密方式" htmlFor="admin-smtp-tls">
          <select
            id="admin-smtp-tls"
            className="select"
            value={smtpTls}
            onChange={(event) => setSmtpTls(event.target.value)}
            disabled={saving}
          >
            <option value="ssl">SSL/TLS（常用 465）</option>
            <option value="starttls">STARTTLS（常用 587）</option>
          </select>
        </FormField>
      </details>
      <p className="form-note">保存后，新的验证码和找回密码邮件会使用此配置；授权码不会回显，也不会写入浏览器存储。</p>
      <div className="form-actions">
        <Button variant="primary" type="submit" loading={saving}>
          保存邮箱设置
        </Button>
      </div>
    </form>
  );
}

interface AdminUserEditModalProps {
  user: User | null;
  currentUserId?: number;
  open: boolean;
  onClose: () => void;
}

function AdminUserEditModal({ user, currentUserId, open, onClose }: AdminUserEditModalProps) {
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AdminRole>('user');
  const [status, setStatus] = useState<AdminUserStatus>('active');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const isSelf = Boolean(user && user.id === currentUserId);

  useEffect(() => {
    if (!open || !user) return;
    setDisplayName(user.displayName || '');
    setEmail(user.email || '');
    setRole(user.role as AdminRole);
    setStatus(user.status === 'deleted' ? 'disabled' : user.status);
    setError('');
    // 只在打开或切换用户时重置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user?.id]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!user) return;
    if (!displayName.trim()) {
      setError('请填写显示名称。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.patch<User>(`/admin/users/${user.id}`, {
        displayName: displayName.trim(),
        email: email.trim() || null,
        ...(isSelf ? {} : { role, status }),
      });
      toast('用户信息已更新', 'success');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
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
      title="编辑用户"
      size="sm"
      footer={
        <>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="admin-user-form" loading={saving}>
            保存修改
          </Button>
        </>
      }
    >
      <form id="admin-user-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <div className="admin-user-summary">
          <Avatar name={user?.displayName || user?.username || ''} src={user?.avatar} size={38} />
          <div>
            <strong>{user?.displayName || user?.username}</strong>
            <span>@{user?.username}</span>
          </div>
        </div>
        <FormField label="显示名称" htmlFor="admin-user-name" required>
          <input
            id="admin-user-name"
            className="input"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            disabled={saving}
          />
        </FormField>
        <FormField label="邮箱" htmlFor="admin-user-email">
          <input
            id="admin-user-email"
            className="input"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={saving}
          />
        </FormField>
        <div className="form-row two-cols">
          <FormField label="角色" htmlFor="admin-user-role">
            <select
              id="admin-user-role"
              className="select"
              value={role}
              onChange={(event) => setRole(event.target.value as AdminRole)}
              disabled={saving || isSelf}
            >
              {(['user', 'moderator', 'admin', 'guest'] as AdminRole[]).map((item) => (
                <option key={item} value={item}>
                  {userRoleLabels[item] || item}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="状态" htmlFor="admin-user-status">
            <select
              id="admin-user-status"
              className="select"
              value={status}
              onChange={(event) => setStatus(event.target.value as AdminUserStatus)}
              disabled={saving || isSelf}
            >
              <option value="active">正常</option>
              <option value="disabled">已禁用</option>
            </select>
          </FormField>
        </div>
        {isSelf && <p className="form-note">不能修改自己的角色或禁用自己。</p>}
      </form>
    </Modal>
  );
}


interface CreateUserModalProps {
  open: boolean;
  onClose: () => void;
}

function CreateUserModal({ open, onClose }: CreateUserModalProps) {
  const queryClient = useQueryClient();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<AdminRole>('user');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setUsername('');
    setDisplayName('');
    setPassword('');
    setRole('user');
    setError('');
  }, [open]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError('请填写用户名和初始密码。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.post<User>('/admin/users', {
        username: username.trim(),
        displayName: displayName.trim() || undefined,
        password,
        role,
      });
      toast('用户已创建，首次登录需修改密码', 'success');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      onClose();
    } catch (createError) {
      setError(createError instanceof ApiError ? createError.message : '创建用户失败，请稍后重试。');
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
      title="新建用户"
      size="md"
      footer={
        <>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="create-user-form" loading={saving}>
            创建用户
          </Button>
        </>
      }
    >
      <form id="create-user-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <FormField label="用户名" htmlFor="create-user-username" required hint="3-32 位小写字母、数字或 _ . -">
          <input
            id="create-user-username"
            className="input"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="off"
            disabled={saving}
            autoFocus
          />
        </FormField>
        <FormField label="显示名称" htmlFor="create-user-display-name">
          <input
            id="create-user-display-name"
            className="input"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            disabled={saving}
          />
        </FormField>
        <div className="form-row two-cols">
          <FormField label="初始密码" htmlFor="create-user-password" required>
            <input
              id="create-user-password"
              className="input"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              disabled={saving}
            />
          </FormField>
          <FormField label="角色" htmlFor="create-user-role">
            <select id="create-user-role" className="select" value={role} onChange={(event) => setRole(event.target.value as AdminRole)} disabled={saving}>
              {(['user', 'moderator', 'admin', 'guest'] as AdminRole[]).map((item) => (
                <option key={item} value={item}>
                  {userRoleLabels[item] || item}
                </option>
              ))}
            </select>
          </FormField>
        </div>
        <p className="form-note">新用户首次登录必须修改初始密码后才能继续使用。</p>
      </form>
    </Modal>
  );
}

function AdminUsersTab() {
  const { user: currentUser } = useAuth();
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [editing, setEditing] = useState<User | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const queryClient = useQueryClient();
  const confirm = useConfirm();

  const usersQuery = useQuery<ListResponse<User>>({
    queryKey: ['admin', 'users', deferredSearch.trim()],
    queryFn: () =>
      api.get<ListResponse<User>>(
        `/admin/users${queryString({ q: deferredSearch.trim() || undefined, limit: 100, offset: 0 })}`,
        { silent: true },
      ),
    staleTime: 10 * 1000,
  });

  const users = usersQuery.data?.items || [];

  async function deleteUser(target: User) {
    const confirmed = await confirm({
      title: '注销用户',
      message: `确认注销「${target.displayName || target.username}」？历史消息、反馈和帖子会保留，署名显示为已注销用户。`,
      confirmText: '注销',
      danger: true,
    });
    if (!confirmed) return;
    setDeletingId(target.id);
    try {
      await api.delete(`/admin/users/${target.id}`);
      toast('用户已注销', 'success');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
    } catch (deleteError) {
      toast(deleteError instanceof ApiError ? deleteError.message : '注销失败，请稍后重试。', 'error');
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="panel admin-users-panel">
      <div className="section-heading">
        <h2>用户管理 <span className="count-chip">{usersQuery.data?.total ?? users.length}</span></h2>
        <div className="admin-users-actions">
          <div className="admin-search-box">
            <Icon name="search" size={15} />
            <input
              className="input input-with-icon"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索用户名或显示名称"
              aria-label="搜索用户"
            />
          </div>
          <Button variant="primary" size="sm" icon={<Icon name="plus" size={15} />} onClick={() => setCreateOpen(true)}>
            新建用户
          </Button>
        </div>
      </div>
      {usersQuery.isLoading ? (
        <LoadingState label="正在加载用户…" />
      ) : usersQuery.isError ? (
        <ErrorState error={usersQuery.error} onRetry={() => void usersQuery.refetch()} />
      ) : users.length === 0 ? (
        <EmptyState compact icon="users" title="没有找到用户" description="换一个关键词再试。" />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>用户</th>
                <th>邮箱</th>
                <th>角色</th>
                <th>状态</th>
                <th>加入时间</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td>
                    <div className="table-user">
                      <Avatar name={user.displayName || user.username} src={user.avatar} size={30} />
                      <div>
                        <strong>{user.displayName || user.username}</strong>
                        <span>@{user.username}{user.kind === 'agent' ? ' · Agent' : ''}</span>
                      </div>
                    </div>
                  </td>
                  <td>{user.email || '—'}</td>
                  <td>
                    <span className={cx('tag', `tag-user-role-${user.role}`)}>{userRoleLabels[user.role] || user.role}</span>
                  </td>
                  <td>
                    <span className={cx('status-badge', user.status === 'active' ? 'is-active' : 'is-disabled')}>
                      {user.status === 'active' ? '正常' : user.status === 'deleted' ? '已注销' : '已禁用'}
                    </span>
                  </td>
                  <td>{formatDateTime(user.createdAt)}</td>
                  <td>
                    <div className="row-actions">
                      {user.status !== 'deleted' && (
                        <Button variant="ghost" size="sm" icon={<Icon name="edit" size={14} />} onClick={() => setEditing(user)}>
                          编辑
                        </Button>
                      )}
                      {user.kind === 'user' && user.id !== currentUser?.id && user.status !== 'deleted' && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-danger"
                          loading={deletingId === user.id}
                          onClick={() => void deleteUser(user)}
                        >
                          注销
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AdminUserEditModal
        user={editing}
        currentUserId={currentUser?.id}
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
      />
      <CreateUserModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </section>
  );
}

function AdminRequestsTab() {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [roles, setRoles] = useState<Record<number, 'user' | 'admin'>>({});
  const [busyId, setBusyId] = useState<number | null>(null);

  const requestsQuery = useQuery<ListResponse<RegistrationRequest>>({
    queryKey: ['admin', 'registration-requests'],
    queryFn: () => api.get<ListResponse<RegistrationRequest>>('/admin/registration-requests', { silent: true }),
    staleTime: 10 * 1000,
  });

  const requests = requestsQuery.data?.items || [];

  async function approve(request: RegistrationRequest) {
    const confirmed = await confirm({
      title: '通过注册申请',
      message: `确认让 ${request.displayName}（@${request.username}）加入这个实例？`,
      confirmText: '通过',
    });
    if (!confirmed) return;
    setBusyId(request.id);
    try {
      await api.post(`/admin/registration-requests/${request.id}/approve`, {
        role: roles[request.id] || 'user',
      });
      toast('注册申请已通过', 'success');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'registration-requests'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
    } catch (approveError) {
      toast(approveError instanceof ApiError ? approveError.message : '操作失败，请稍后重试。', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function reject(request: RegistrationRequest) {
    const confirmed = await confirm({
      title: '拒绝注册申请',
      message: `确认拒绝 ${request.displayName}（@${request.username}）的注册申请？`,
      confirmText: '拒绝',
      danger: true,
    });
    if (!confirmed) return;
    setBusyId(request.id);
    try {
      await api.post(`/admin/registration-requests/${request.id}/reject`);
      toast('注册申请已拒绝', 'success');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'registration-requests'] });
    } catch (rejectError) {
      toast(rejectError instanceof ApiError ? rejectError.message : '操作失败，请稍后重试。', 'error');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="panel">
      <div className="section-heading">
        <h2>注册审核 <span className="count-chip">{requests.length}</span></h2>
        <Button variant="ghost" size="sm" icon={<Icon name="refresh" size={14} />} onClick={() => void requestsQuery.refetch()}>
          刷新
        </Button>
      </div>
      {requestsQuery.isLoading ? (
        <LoadingState label="正在加载注册申请…" />
      ) : requestsQuery.isError ? (
        <ErrorState error={requestsQuery.error} onRetry={() => void requestsQuery.refetch()} />
      ) : requests.length === 0 ? (
        <EmptyState compact icon="user" title="没有待审核的注册申请" description="新的申请会出现在这里。" />
      ) : (
        <ul className="request-list">
          {requests.map((request) => (
            <li className="request-row" key={request.id}>
              <div className="request-main">
                <Avatar name={request.displayName} size={38} />
                <div>
                  <strong>{request.displayName}</strong>
                  <span>
                    @{request.username}
                    {request.email ? ` · ${request.email}` : ''}
                  </span>
                  <time>{formatDateTime(request.createdAt)}</time>
                </div>
              </div>
              {request.status === 'pending' ? (
                <div className="request-actions">
                  <select
                    className="select select-compact"
                    aria-label="批准为角色"
                    value={roles[request.id] || 'user'}
                    onChange={(event) =>
                      setRoles((current) => ({ ...current, [request.id]: event.target.value as 'user' | 'admin' }))
                    }
                    disabled={busyId === request.id}
                  >
                    <option value="user">普通用户</option>
                    <option value="admin">管理员</option>
                  </select>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={busyId === request.id}
                    onClick={() => void approve(request)}
                  >
                    通过
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-danger"
                    disabled={busyId === request.id}
                    onClick={() => void reject(request)}
                  >
                    拒绝
                  </Button>
                </div>
              ) : (
                <span className="tag">{request.status === 'approved' ? '已通过' : request.status === 'rejected' ? '已拒绝' : request.status}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface CreateInviteModalProps {
  open: boolean;
  onClose: () => void;
}

function CreateInviteModal({ open, onClose }: CreateInviteModalProps) {
  const queryClient = useQueryClient();
  const [maxUses, setMaxUses] = useState('1');
  const [expiresInHours, setExpiresInHours] = useState('72');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setError('');
      setMaxUses('1');
      setExpiresInHours('72');
      setNote('');
    }
  }, [open]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const uses = Number(maxUses);
    const hours = Number(expiresInHours);
    if (!Number.isInteger(uses) || uses < 1) {
      setError('最大使用次数需要是大于等于 1 的整数。');
      return;
    }
    if (!Number.isFinite(hours) || hours <= 0) {
      setError('有效期需要大于 0 小时。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const created = await api.post<AdminInvite>('/admin/invites', {
        maxUses: uses,
        expiresInHours: hours,
        note: note.trim(),
      });
      toast(`邀请码已创建：${created.code}`, 'success', 6000);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'invites'] });
      onClose();
    } catch (createError) {
      setError(createError instanceof ApiError ? createError.message : '创建邀请码失败，请稍后重试。');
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
      title="创建邀请码"
      size="sm"
      footer={
        <>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="invite-create-form" loading={saving}>
            生成邀请码
          </Button>
        </>
      }
    >
      <form id="invite-create-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <FormField label="最大使用次数" htmlFor="invite-max-uses" required>
          <input
            id="invite-max-uses"
            className="input"
            type="number"
            min={1}
            step={1}
            value={maxUses}
            onChange={(event) => setMaxUses(event.target.value)}
            disabled={saving}
            autoFocus
          />
        </FormField>
        <FormField label="有效小时数" htmlFor="invite-expires" required hint="默认 72 小时。">
          <input
            id="invite-expires"
            className="input"
            type="number"
            min={1}
            step={1}
            value={expiresInHours}
            onChange={(event) => setExpiresInHours(event.target.value)}
            disabled={saving}
          />
        </FormField>
        <FormField label="用途备注" htmlFor="invite-note" hint="例如：给测试团队、活动报名。">
          <input
            id="invite-note"
            className="input"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={200}
            placeholder="可选"
            disabled={saving}
          />
        </FormField>
      </form>
    </Modal>
  );
}

function AdminInvitesTab() {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [createOpen, setCreateOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const invitesQuery = useQuery<ListResponse<AdminInvite>>({
    queryKey: ['admin', 'invites'],
    queryFn: () => api.get<ListResponse<AdminInvite>>('/admin/invites', { silent: true }),
    staleTime: 15 * 1000,
  });

  const invites = invitesQuery.data?.items || [];

  async function deleteInvite(invite: AdminInvite) {
    const confirmed = await confirm({
      title: '删除邀请码',
      message: `确认删除邀请码 ${invite.code}？未使用的名额会立即失效。`,
      confirmText: '删除',
      danger: true,
    });
    if (!confirmed) return;
    setDeletingId(invite.id);
    try {
      await api.delete(`/admin/invites/${invite.id}`);
      toast('邀请码已删除', 'success');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'invites'] });
    } catch (deleteError) {
      toast(deleteError instanceof ApiError ? deleteError.message : '删除失败，请稍后重试。', 'error');
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="panel">
      <div className="section-heading">
        <h2>邀请码 <span className="count-chip">{invites.length}</span></h2>
        <Button variant="primary" size="sm" icon={<Icon name="plus" size={14} />} onClick={() => setCreateOpen(true)}>
          创建邀请码
        </Button>
      </div>
      {invitesQuery.isLoading ? (
        <LoadingState label="正在加载邀请码…" />
      ) : invitesQuery.isError ? (
        <ErrorState error={invitesQuery.error} onRetry={() => void invitesQuery.refetch()} />
      ) : invites.length === 0 ? (
        <EmptyState
          icon="key"
          title="还没有邀请码"
          description="创建邀请码，让新成员可以加入这个实例。"
          action={
            <Button variant="primary" icon={<Icon name="plus" size={16} />} onClick={() => setCreateOpen(true)}>
              创建邀请码
            </Button>
          }
        />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>邀请码</th>
                <th>用途</th>
                <th>创建人</th>
                <th>使用情况</th>
                <th>状态</th>
                <th>到期时间</th>
                <th>创建时间</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {invites.map((invite) => (
                <tr key={invite.id}>
                  <td>
                    <button
                      type="button"
                      className="invite-code-button"
                      onClick={() => void copyText(invite.code, '邀请码')}
                      title="点击复制邀请码"
                    >
                      <code>{invite.code}</code>
                      <Icon name="copy" size={14} />
                    </button>
                  </td>
                  <td>{invite.note || '—'}</td>
                  <td>{invite.createdBy ? (invite.createdBy.displayName || invite.createdBy.username) : '—'}</td>
                  <td>
                    {invite.usedCount} / {invite.maxUses ?? '不限'}
                  </td>
                  <td>
                    <span className={cx('status-badge', invite.active ? 'is-active' : 'is-disabled')}>
                      {invite.active ? '可用' : '已失效'}
                    </span>
                  </td>
                  <td>{invite.expiresAt ? formatDateTime(invite.expiresAt) : '不过期'}</td>
                  <td>{formatDateTime(invite.createdAt)}</td>
                  <td>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-danger"
                      loading={deletingId === invite.id}
                      onClick={() => void deleteInvite(invite)}
                    >
                      删除
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <CreateInviteModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </section>
  );
}

interface CreateAnnouncementModalProps {
  open: boolean;
  onClose: () => void;
}

function CreateAnnouncementModal({ open, onClose }: CreateAnnouncementModalProps) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [pinned, setPinned] = useState(false);
  const [showBanner, setShowBanner] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setError('');
      setTitle('');
      setBody('');
      setPinned(false);
      setShowBanner(false);
    }
  }, [open]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || !body.trim()) {
      setError('请填写公告标题和正文。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.post<Announcement>('/admin/announcements', {
        title: title.trim(),
        body: body.trim(),
        pinned,
        showBanner,
      });
      toast('公告已发布', 'success');
      void queryClient.invalidateQueries({ queryKey: ['announcements'] });
      onClose();
    } catch (createError) {
      setError(createError instanceof ApiError ? createError.message : '发布失败，请稍后重试。');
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
      title="发布公告"
      size="md"
      footer={
        <>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="announcement-form" loading={saving}>
            发布公告
          </Button>
        </>
      }
    >
      <form id="announcement-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <FormField label="标题" htmlFor="announcement-title" required>
          <input
            id="announcement-title"
            className="input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={160}
            disabled={saving}
            autoFocus
          />
        </FormField>
        <FormField label="正文" htmlFor="announcement-body" required>
          <textarea
            id="announcement-body"
            className="textarea"
            rows={6}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            disabled={saving}
          />
        </FormField>
        <Switch
          checked={pinned}
          onChange={setPinned}
          label="置顶公告"
          description="置顶公告会显示在其他公告之前。"
          disabled={saving}
        />
        <Switch
          checked={showBanner}
          onChange={setShowBanner}
          label="横幅展示"
          description="在 AppShell 顶部显示最新一条横幅公告，用户可关闭。"
          disabled={saving}
        />
      </form>
    </Modal>
  );
}

interface ReleaseFormAsset {
  platform: string;
  url: string;
  size: string;
  sha256: string;
}

const emptyAsset = (): ReleaseFormAsset => ({
  platform: 'web',
  url: '',
  size: '',
  sha256: '',
});

function CreateReleaseModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [version, setVersion] = useState('');
  const [notes, setNotes] = useState('');
  const [assets, setAssets] = useState<ReleaseFormAsset[]>([emptyAsset()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setError('');
      setVersion('');
      setNotes('');
      setAssets([emptyAsset()]);
    }
  }, [open]);

  function updateAsset(index: number, patch: Partial<ReleaseFormAsset>) {
    setAssets((current) => current.map((asset, i) => (i === index ? { ...asset, ...patch } : asset)));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!version.trim() || !notes.trim()) {
      setError('请填写版本号和更新说明。');
      return;
    }
    const prepared: ReleaseAsset[] = [];
    for (const asset of assets) {
      if (!asset.url.trim()) continue;
      const size = asset.size.trim() ? Number(asset.size) : undefined;
      if (size !== undefined && (!Number.isFinite(size) || size < 0)) {
        setError('附件大小需要是非负数字。');
        return;
      }
      const sha = asset.sha256.trim();
      if (sha && !/^[a-fA-F0-9]{64}$/.test(sha)) {
        setError('SHA-256 需要是 64 位十六进制字符。');
        return;
      }
      prepared.push({
        platform: asset.platform,
        url: asset.url.trim(),
        ...(size !== undefined ? { size } : {}),
        ...(sha ? { sha256: sha.toLowerCase() } : {}),
      });
    }
    setSaving(true);
    setError('');
    try {
      await api.post<Release>('/admin/releases', {
        version: version.trim(),
        notes: notes.trim(),
        assets: prepared,
      });
      toast('版本已发布', 'success');
      void queryClient.invalidateQueries({ queryKey: ['releases'] });
      onClose();
    } catch (createError) {
      setError(createError instanceof ApiError ? createError.message : '发布失败，请稍后重试。');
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
      title="发布版本"
      size="lg"
      footer={
        <>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="release-form" loading={saving}>
            发布版本
          </Button>
        </>
      }
    >
      <form id="release-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <FormField label="版本号" htmlFor="release-version" required>
          <input
            id="release-version"
            className="input"
            value={version}
            onChange={(event) => setVersion(event.target.value)}
            placeholder="例如 v0.3.0"
            maxLength={40}
            disabled={saving}
            autoFocus
          />
        </FormField>
        <FormField label="更新说明" htmlFor="release-notes" required>
          <textarea
            id="release-notes"
            className="textarea"
            rows={5}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="这一版有哪些变化？"
            disabled={saving}
          />
        </FormField>
        <div className="release-assets-editor">
          <div className="section-heading">
            <h3>下载资产</h3>
            <Button
              variant="secondary"
              size="sm"
              icon={<Icon name="plus" size={14} />}
              disabled={saving}
              onClick={() => setAssets((current) => [...current, emptyAsset()])}
            >
              添加资产
            </Button>
          </div>
          {assets.map((asset, index) => (
            <div className="release-asset-form" key={index}>
              <div className="form-row two-cols">
                <FormField label="平台" htmlFor={`release-asset-platform-${index}`}>
                  <select
                    id={`release-asset-platform-${index}`}
                    className="select"
                    value={asset.platform}
                    onChange={(event) => updateAsset(index, { platform: event.target.value })}
                    disabled={saving}
                  >
                    {RELEASE_PLATFORMS.map((platform) => (
                      <option value={platform} key={platform}>
                        {platformLabels[platform] || platform}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="下载地址" htmlFor={`release-asset-url-${index}`}>
                  <input
                    id={`release-asset-url-${index}`}
                    className="input"
                    value={asset.url}
                    onChange={(event) => updateAsset(index, { url: event.target.value })}
                    placeholder="https://… 或相对地址"
                    disabled={saving}
                  />
                </FormField>
              </div>
              <div className="release-asset-row">
                <FormField label="大小（字节，可选）" htmlFor={`release-asset-size-${index}`}>
                  <input
                    id={`release-asset-size-${index}`}
                    className="input"
                    type="number"
                    min={0}
                    value={asset.size}
                    onChange={(event) => updateAsset(index, { size: event.target.value })}
                    disabled={saving}
                  />
                </FormField>
                <FormField label="SHA-256（可选）" htmlFor={`release-asset-sha-${index}`}>
                  <input
                    id={`release-asset-sha-${index}`}
                    className="input"
                    value={asset.sha256}
                    onChange={(event) => updateAsset(index, { sha256: event.target.value })}
                    placeholder="64 位十六进制"
                    disabled={saving}
                  />
                </FormField>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-danger release-asset-remove"
                  disabled={saving || assets.length === 1}
                  onClick={() => setAssets((current) => current.filter((_, i) => i !== index))}
                >
                  移除
                </Button>
              </div>
            </div>
          ))}
          <p className="form-note">下载地址留空的行不会被提交。</p>
        </div>
      </form>
    </Modal>
  );
}

function AdminContentTab() {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [announcementOpen, setAnnouncementOpen] = useState(false);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const announcementsQuery = useQuery<ListResponse<Announcement>>({
    queryKey: ['announcements'],
    queryFn: () => api.get<ListResponse<Announcement>>('/announcements?limit=50', { silent: true }),
    staleTime: 15 * 1000,
  });

  const releasesQuery = useQuery<ListResponse<Release>>({
    queryKey: ['releases'],
    queryFn: () => api.get<ListResponse<Release>>('/releases?limit=50', { silent: true }),
    staleTime: 15 * 1000,
  });

  async function deleteAnnouncement(item: Announcement) {
    const confirmed = await confirm({
      title: '删除公告',
      message: `确认删除公告「${item.title}」？`,
      confirmText: '删除',
      danger: true,
    });
    if (!confirmed) return;
    setDeleting(`announcement-${item.id}`);
    try {
      await api.delete(`/admin/announcements/${item.id}`);
      toast('公告已删除', 'success');
      void queryClient.invalidateQueries({ queryKey: ['announcements'] });
    } catch (deleteError) {
      toast(deleteError instanceof ApiError ? deleteError.message : '删除失败，请稍后重试。', 'error');
    } finally {
      setDeleting(null);
    }
  }

  async function deleteRelease(item: Release) {
    const confirmed = await confirm({
      title: '删除版本',
      message: `确认删除版本 ${item.version}？`,
      confirmText: '删除',
      danger: true,
    });
    if (!confirmed) return;
    setDeleting(`release-${item.id}`);
    try {
      await api.delete(`/admin/releases/${item.id}`);
      toast('版本已删除', 'success');
      void queryClient.invalidateQueries({ queryKey: ['releases'] });
    } catch (deleteError) {
      toast(deleteError instanceof ApiError ? deleteError.message : '删除失败，请稍后重试。', 'error');
    } finally {
      setDeleting(null);
    }
  }

  const announcements = announcementsQuery.data?.items || [];
  const releases = releasesQuery.data?.items || [];

  return (
    <div className="admin-content-grid">
      <section className="panel">
        <div className="section-heading">
          <h2>公告 <span className="count-chip">{announcements.length}</span></h2>
          <Button variant="primary" size="sm" icon={<Icon name="plus" size={14} />} onClick={() => setAnnouncementOpen(true)}>
            发布公告
          </Button>
        </div>
        {announcementsQuery.isLoading ? (
          <LoadingState compact label="正在加载公告…" />
        ) : announcementsQuery.isError ? (
          <ErrorState error={announcementsQuery.error} compact onRetry={() => void announcementsQuery.refetch()} />
        ) : announcements.length === 0 ? (
          <EmptyState compact icon="bell" title="还没有公告" description="发布公告，让成员了解最新动态。" />
        ) : (
          <ul className="admin-content-list">
            {announcements.map((item) => (
              <li className="admin-content-row" key={item.id}>
                <div>
                  <strong>
                    {item.title}
                    {item.pinned && <span className="tag tag-brand">置顶</span>}
                  </strong>
                  <p>{item.body}</p>
                  <span className="muted-text">{formatDateTime(item.createdAt)}</span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-danger"
                  loading={deleting === `announcement-${item.id}`}
                  onClick={() => void deleteAnnouncement(item)}
                >
                  删除
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel">
        <div className="section-heading">
          <h2>版本发布 <span className="count-chip">{releases.length}</span></h2>
          <Button variant="primary" size="sm" icon={<Icon name="plus" size={14} />} onClick={() => setReleaseOpen(true)}>
            发布版本
          </Button>
        </div>
        {releasesQuery.isLoading ? (
          <LoadingState compact label="正在加载版本…" />
        ) : releasesQuery.isError ? (
          <ErrorState error={releasesQuery.error} compact onRetry={() => void releasesQuery.refetch()} />
        ) : releases.length === 0 ? (
          <EmptyState compact icon="download" title="还没有版本发布" description="发布一个版本，提供客户端下载。" />
        ) : (
          <ul className="admin-content-list">
            {releases.map((item) => (
              <li className="admin-content-row" key={item.id}>
                <div>
                  <strong>{item.version}</strong>
                  <p>{item.notes}</p>
                  <span className="muted-text">
                    {formatDateTime(item.createdAt)} · {item.assets.length} 个下载资产
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-danger"
                  loading={deleting === `release-${item.id}`}
                  onClick={() => void deleteRelease(item)}
                >
                  删除
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <CreateAnnouncementModal open={announcementOpen} onClose={() => setAnnouncementOpen(false)} />
      <CreateReleaseModal open={releaseOpen} onClose={() => setReleaseOpen(false)} />
    </div>
  );
}

function AdminAuditTab() {
  const auditQuery = useQuery<ListResponse<AuditEntry>>({
    queryKey: ['admin', 'audit'],
    queryFn: () => api.get<ListResponse<AuditEntry>>('/admin/audit?limit=100&offset=0', { silent: true }),
    staleTime: 15 * 1000,
  });
  const entries = auditQuery.data?.items || [];

  function detailText(detail: unknown) {
    if (detail === undefined || detail === null) return '';
    if (typeof detail === 'string') return detail;
    try {
      return JSON.stringify(detail);
    } catch {
      return String(detail);
    }
  }

  return (
    <section className="panel">
      <div className="section-heading">
        <h2>审计日志</h2>
        <Button variant="ghost" size="sm" icon={<Icon name="refresh" size={14} />} onClick={() => void auditQuery.refetch()}>
          刷新
        </Button>
      </div>
      {auditQuery.isLoading ? (
        <LoadingState label="正在加载审计日志…" />
      ) : auditQuery.isError ? (
        <ErrorState error={auditQuery.error} onRetry={() => void auditQuery.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState compact icon="shield" title="还没有审计记录" description="关键管理操作会记录在这里。" />
      ) : (
        <div className="table-wrap">
          <table className="data-table audit-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>操作人</th>
                <th>操作</th>
                <th>目标</th>
                <th>详情</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td>{formatDateTime(entry.createdAt)}</td>
                  <td>{entry.actor ? entry.actor.displayName || entry.actor.username : '系统'}</td>
                  <td><code>{entry.action}</code></td>
                  <td>{entry.target}</td>
                  <td>
                    <span className="audit-detail" title={detailText(entry.detail)}>
                      {detailText(entry.detail) || '—'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function AdminPage() {
  const [tab, setTab] = useState<AdminTab>('overview');
  const settingsQuery = useQuery<Instance>({
    queryKey: ['admin', 'settings'],
    queryFn: () => api.get<Instance>('/admin/settings', { silent: true }),
    staleTime: 30 * 1000,
  });

  return (
    <div className="page admin-page">
      <div className="page-heading">
        <div>
          <h1>管理后台</h1>
          <p>管理实例、成员、内容与接入配置。</p>
        </div>
      </div>

      <div className="page-toolbar admin-tabs">
        <Segmented<AdminTab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'overview', label: '概览' },
            { value: 'users', label: '用户' },
            { value: 'requests', label: '注册审核' },
            { value: 'invites', label: '邀请码' },
            { value: 'content', label: '内容发布' },
            { value: 'settings', label: '站点设置' },
            { value: 'audit', label: '审计日志' },
          ]}
        />
      </div>

      {tab === 'overview' && <AdminOverview onOpenRequests={() => setTab('requests')} />}
      {tab === 'users' && <AdminUsersTab />}
      {tab === 'requests' && <AdminRequestsTab />}
      {tab === 'invites' && <AdminInvitesTab />}
      {tab === 'content' && <AdminContentTab />}
      {tab === 'settings' &&
        (settingsQuery.isLoading ? (
          <LoadingState label="正在加载站点设置…" />
        ) : settingsQuery.isError || !settingsQuery.data ? (
          <ErrorState error={settingsQuery.error} onRetry={() => void settingsQuery.refetch()} />
        ) : (
          <AdminSettingsTab instance={settingsQuery.data} />
        ))}
      {tab === 'audit' && <AdminAuditTab />}
    </div>
  );
}
