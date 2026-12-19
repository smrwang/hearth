import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { storeCachedInstance, useInstance } from '../lib/useInstance';
import type {
  AdminInvite,
  Group,
  Instance,
  ListResponse,
  OnboardingState,
  Project,
  User,
} from '../types';
import { ApiError, api, appUrl } from '../lib/api';
import { copyToClipboard } from '../lib/clipboard';
import { cx, formatDateTime } from '../lib/format';
import { toast } from '../lib/toast';
import { useAuth } from '../context/AuthContext';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { FormField } from '../components/FormField';
import { Icon } from '../components/Icon';
import { ErrorState, LoadingState } from '../components/States';

type StepKey = 'welcome' | 'site' | 'invite' | 'workspace' | 'launch' | 'profile' | 'explore';

interface StepDef {
  key: StepKey;
  label: string;
  short: string;
  icon: string;
}

const ADMIN_STEPS: StepDef[] = [
  { key: 'welcome', label: '开始', short: '认识 Hearth', icon: 'sparkles' },
  { key: 'site', label: '站点资料', short: '名称、简介与注册方式', icon: 'server' },
  { key: 'invite', label: '邀请伙伴', short: '生成第一条邀请链接', icon: 'users' },
  { key: 'workspace', label: '建立空间', short: '第一个群聊与项目', icon: 'projects' },
  { key: 'launch', label: '上线与接入', short: 'Agent、域名与完成', icon: 'globe' },
];

const USER_STEPS: StepDef[] = [
  { key: 'welcome', label: '开始', short: '欢迎来到 Hearth', icon: 'sparkles' },
  { key: 'profile', label: '个人资料', short: '让大家认识你', icon: 'edit' },
  { key: 'explore', label: '开始探索', short: '消息、反馈与协作', icon: 'chat' },
];

const REGISTRATION_OPTIONS: Array<{
  value: Instance['registration'];
  title: string;
  description: string;
}> = [
  { value: 'open', title: '开放注册', description: '任何人都能创建账号，适合公开社区和试用。' },
  { value: 'invite', title: '邀请码注册', description: '只有持有效邀请码的人可以注册，适合团队。' },
  { value: 'approval', title: '申请审核', description: '用户提交申请，管理员审核后才创建账号。' },
  { value: 'closed', title: '关闭注册', description: '停止接受新账号，已有成员照常使用。' },
];

const REGISTRATION_NOTES: Record<Instance['registration'], string> = {
  open: '当前开放注册：拿到链接的人可以直接注册，邀请码不是必需。',
  invite: '当前为邀请码注册：只有持有有效邀请码的人可以注册。',
  approval: '当前为申请审核：新注册会进入管理后台等待审核，邀请链接可帮助对方填写邀请码。',
  closed: '当前关闭注册：邀请链接暂时不会生效，请先回到「站点资料」修改注册方式。',
};

function errorText(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

export function OnboardingPage() {
  const { user, updateUser } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isAdmin = user?.role === 'admin';
  const steps = isAdmin ? ADMIN_STEPS : USER_STEPS;
  const [step, setStep] = useState(0);
  const safeStep = Math.max(0, Math.min(step, steps.length - 1));
  const currentStep = steps[safeStep];
  const stepKey = currentStep.key;

  const [pending, setPending] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');

  const [siteName, setSiteName] = useState('');
  const [siteDescription, setSiteDescription] = useState('');
  const [registration, setRegistration] = useState<Instance['registration']>('open');
  const [siteReady, setSiteReady] = useState(false);

  const [profileName, setProfileName] = useState(user?.displayName || '');
  const [profileBio, setProfileBio] = useState(user?.bio || '');

  const [generatedInvite, setGeneratedInvite] = useState<AdminInvite | null>(null);
  const [groupName, setGroupName] = useState('');
  const [projectName, setProjectName] = useState('');

  const onboardingQuery = useQuery<OnboardingState>({
    queryKey: ['onboarding'],
    queryFn: () => api.get<OnboardingState>('/me/onboarding', { silent: true }),
    enabled: Boolean(isAdmin),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  const instanceQuery = useInstance();

  const invitesQuery = useQuery<ListResponse<AdminInvite>>({
    queryKey: ['admin', 'invites'],
    queryFn: () => api.get<ListResponse<AdminInvite>>('/admin/invites', { silent: true }),
    enabled: Boolean(isAdmin) && stepKey === 'invite',
    staleTime: 15 * 1000,
  });

  const groupsQuery = useQuery<ListResponse<Group>>({
    queryKey: ['groups'],
    queryFn: () => api.get<ListResponse<Group>>('/groups', { silent: true }),
    enabled: Boolean(isAdmin) && (stepKey === 'workspace' || stepKey === 'launch'),
    staleTime: 15 * 1000,
  });

  const projectsQuery = useQuery<ListResponse<Project>>({
    queryKey: ['projects'],
    queryFn: () => api.get<ListResponse<Project>>('/projects', { silent: true }),
    enabled: Boolean(isAdmin) && (stepKey === 'workspace' || stepKey === 'launch'),
    staleTime: 15 * 1000,
  });

  useEffect(() => {
    if (!instanceQuery.data || siteReady) return;
    setSiteName(instanceQuery.data.name || '');
    setSiteDescription(instanceQuery.data.description || '');
    setRegistration(instanceQuery.data.registration || 'open');
    setGroupName(`${instanceQuery.data.name || 'Hearth'} 交流群`.slice(0, 80));
    setProjectName(`${instanceQuery.data.name || 'Hearth'} 协作`.slice(0, 80));
    setSiteReady(true);
  }, [instanceQuery.data, siteReady]);

  useEffect(() => {
    if (!user) return;
    if (!isAdmin) {
      navigate('/chat', { replace: true });
      return;
    }
    if (onboardingQuery.data?.completed) navigate('/chat', { replace: true });
  }, [isAdmin, navigate, onboardingQuery.data?.completed, user]);

  if (!user) return null;
  const currentUser = user;

  const saving = pending !== null;
  const savedRegistration = instanceQuery.data?.registration || 'open';
  const groups = groupsQuery.data?.items || [];
  const projects = projectsQuery.data?.items || [];
  const activeInvite =
    generatedInvite ||
    (invitesQuery.data?.items || []).find(
      (invite) =>
        invite.active &&
        (invite.maxUses === undefined || invite.usedCount < invite.maxUses) &&
        (!invite.expiresAt || new Date(invite.expiresAt).getTime() > Date.now()),
    );
  const inviteUrl = activeInvite
    ? appUrl(`/register?invite=${encodeURIComponent(activeInvite.code)}`)
    : '';
  const mcpUrl = instanceQuery.data ? `${instanceQuery.data.url.replace(/\/$/, '')}/mcp` : '';
  const displayName = user.displayName || user.username;

  function clearFeedback() {
    setActionError('');
  }

  function goBack() {
    if (saving) return;
    clearFeedback();
    setStep(Math.max(0, safeStep - 1));
  }

  function goNext() {
    if (saving) return;
    clearFeedback();
    setStep(Math.min(steps.length - 1, safeStep + 1));
  }

  async function markComplete(
    message: string,
    kind: 'success' | 'info' = 'success',
  ) {
    if (onboardingQuery.data?.completed) {
      navigate('/chat', { replace: true });
      return;
    }
    setPending('finish');
    clearFeedback();
    try {
      const state = await api.patch<OnboardingState>(
        '/me/onboarding',
        { completed: true },
        { silent: true },
      );
      queryClient.setQueryData(['onboarding'], state);
      const currentInstance = queryClient.getQueryData<Instance>(['instance']);
      if (currentInstance) {
        const nextInstance = { ...currentInstance, setupCompleted: true };
        queryClient.setQueryData(['instance'], nextInstance);
        storeCachedInstance(nextInstance);
      }
      toast(message, kind);
      setPending(null);
      navigate('/chat', { replace: true });
    } catch (error) {
      setActionError(errorText(error, '保存引导进度失败，请稍后重试。'));
      setPending(null);
    }
  }

  function finishOrReturn() {
    const alreadyDone = Boolean(onboardingQuery.data?.completed);
    if (alreadyDone) {
      navigate('/chat', { replace: true });
      return;
    }
    void markComplete(
      isAdmin ? '站点已就绪，开始协作吧。' : '欢迎来到 Hearth，开始探索吧。',
    );
  }

  function skip() {
    const alreadyDone = Boolean(onboardingQuery.data?.completed);
    if (alreadyDone) {
      navigate('/chat', { replace: true });
      return;
    }
    void markComplete('已结束服务器初始化向导，之后不会再自动显示。', 'info');
  }

  async function handleSiteSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving || !siteReady || !isAdmin) return;
    clearFeedback();
    const name = siteName.trim();
    if (!name) {
      setActionError('请先给站点起一个名字。');
      return;
    }
    setPending('site');
    try {
      const unchanged =
        name === (instanceQuery.data?.name || '') &&
        siteDescription.trim() === (instanceQuery.data?.description || '') &&
        registration === savedRegistration;
      if (!unchanged) {
        const updated = await api.patch<Instance>(
          '/admin/settings',
          { name, description: siteDescription.trim(), registration },
          { silent: true },
        );
        queryClient.setQueryData(['instance'], updated);
        void queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] });
        toast('站点资料已保存', 'success');
      }
      setPending(null);
      clearFeedback();
      setStep(Math.min(steps.length - 1, safeStep + 1));
    } catch (error) {
      setActionError(errorText(error, '保存站点资料失败，请稍后重试。'));
      setPending(null);
    }
  }

  async function handleProfileSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    clearFeedback();
    const name = profileName.trim();
    if (!name) {
      setActionError('请填写显示名称。');
      return;
    }
    setPending('profile');
    try {
      const updated = await api.patch<User>(
        '/auth/me',
        { displayName: name, bio: profileBio.trim() },
        { silent: true },
      );
      updateUser(updated);
      toast('个人资料已保存', 'success');
      setPending(null);
      clearFeedback();
      setStep(Math.min(steps.length - 1, safeStep + 1));
    } catch (error) {
      setActionError(errorText(error, '保存个人资料失败，请稍后重试。'));
      setPending(null);
    }
  }

  async function createInvite() {
    if (saving) return;
    clearFeedback();
    if (savedRegistration === 'closed') {
      setActionError('当前注册方式为关闭，请先返回「站点资料」修改注册方式。');
      return;
    }
    setPending('invite');
    try {
      const invite = await api.post<AdminInvite>(
        '/admin/invites',
        { maxUses: 5, expiresInHours: 72 },
        { silent: true },
      );
      setGeneratedInvite(invite);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'invites'] });
      toast('邀请链接已生成', 'success');
      setPending(null);
    } catch (error) {
      setActionError(errorText(error, '创建邀请码失败，请稍后重试。'));
      setPending(null);
    }
  }

  async function copyInviteLink() {
    if (!inviteUrl) return;
    const ok = await copyToClipboard(inviteUrl);
    toast(ok ? '邀请链接已复制' : '复制失败，请手动选择链接。', ok ? 'success' : 'error');
  }

  async function copyInviteCode() {
    if (!activeInvite) return;
    const ok = await copyToClipboard(activeInvite.code);
    toast(ok ? '邀请码已复制' : '复制失败，请手动选择邀请码。', ok ? 'success' : 'error');
  }

  async function createGroup(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    clearFeedback();
    const name = groupName.trim();
    if (!name) {
      setActionError('给群聊起个名字吧。');
      return;
    }
    setPending('group');
    try {
      const group = await api.post<Group>('/groups', { name }, { silent: true });
      setGroupName('');
      void queryClient.invalidateQueries({ queryKey: ['groups'] });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      toast(`群聊「${group.name}」已创建`, 'success');
      setPending(null);
    } catch (error) {
      setActionError(errorText(error, '创建群聊失败，请稍后重试。'));
      setPending(null);
    }
  }

  async function createProject(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    clearFeedback();
    const name = projectName.trim();
    if (!name) {
      setActionError('给项目起个名字吧。');
      return;
    }
    setPending('project');
    try {
      const project = await api.post<Project>('/projects', { name }, { silent: true });
      setProjectName('');
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      toast(`项目「${project.name}」已创建`, 'success');
      setPending(null);
    } catch (error) {
      setActionError(errorText(error, '创建项目失败，请稍后重试。'));
      setPending(null);
    }
  }

  const finalStep = safeStep === steps.length - 1;
  const primaryLabel = finalStep
    ? onboardingQuery.data?.completed
      ? '返回 Hearth'
      : '完成并进入 Hearth'
    : '下一步';
  const primaryDisabled =
    saving ||
    (stepKey === 'site' && (!siteReady || instanceQuery.isLoading)) ||
    (stepKey === 'invite' && savedRegistration === 'closed');
  const progress = steps.length > 1 ? (safeStep / (steps.length - 1)) * 100 : 0;

  function triggerPrimary() {
    if (finalStep) {
      finishOrReturn();
      return;
    }
    if (stepKey === 'site') {
      (document.getElementById('onboarding-site-form') as HTMLFormElement | null)?.requestSubmit();
      return;
    }
    if (stepKey === 'profile') {
      (document.getElementById('onboarding-profile-form') as HTMLFormElement | null)?.requestSubmit();
      return;
    }
    goNext();
  }

  function primaryButton() {
    const actionPending =
      pending === 'finish' || pending === 'site' || pending === 'profile';
    return (
      <Button
        variant="primary"
        size="lg"
        type="button"
        loading={actionPending}
        disabled={saving || primaryDisabled}
        onClick={triggerPrimary}
      >
        {primaryLabel}
      </Button>
    );
  }

  function renderWelcome() {
    const features = isAdmin
      ? [
          { icon: 'server', title: '定好站点', text: '确认名称、简介和注册方式。' },
          { icon: 'users', title: '邀请伙伴', text: '生成邀请链接，控制谁能加入。' },
          { icon: 'globe', title: '上线与接入', text: '配置 Agent、嵌入连接页和自有域名。' },
        ]
      : [
          { icon: 'chat', title: '实时沟通', text: '群聊、私聊和通知，一个地方收齐。' },
          { icon: 'feedback', title: '发出声音', text: '提交反馈、参与投票和讨论。' },
          { icon: 'projects', title: '一起推进', text: '用项目和任务看板跟进每件事。' },
        ];
    return (
      <div className="onboarding-welcome">
        <div className="onboarding-welcome-mark">
          <img src={appUrl('brand/hearth-icon.svg')} alt="" />
        </div>
        <span className="onboarding-kicker">HEARTH FIRST-RUN GUIDE</span>
        <h2>{isAdmin ? `欢迎，${displayName}` : `欢迎加入 ${instanceQuery.data?.name || 'Hearth'}`}</h2>
        <p className="onboarding-lead">
          {isAdmin
            ? '这个实例已经属于你。用两分钟把基础信息、邀请方式和协作空间布置好，之后随时可以修改。'
            : '先完善自己的资料，再看看这里的消息、反馈和协作空间。整个过程随时可以跳过。'}
        </p>
        <div className="onboarding-instance-line">
          <span className="onboarding-instance-icon"><Icon name="globe" size={16} /></span>
          <span>{instanceQuery.data?.name || 'Hearth'}</span>
          <code>{instanceQuery.data?.url || appUrl('')}</code>
        </div>
        <div className="onboarding-feature-grid">
          {features.map((feature) => (
            <div className="onboarding-feature" key={feature.title}>
              <span className="onboarding-feature-icon"><Icon name={feature.icon} size={19} /></span>
              <strong>{feature.title}</strong>
              <p>{feature.text}</p>
            </div>
          ))}
        </div>
        <div className="onboarding-tip">
          <Icon name="info" size={16} />
          <span>向导不会影响已有成员和消息；点击右上角「{isAdmin ? '稍后设置' : '先逛逛'}」可以随时退出。</span>
        </div>
      </div>
    );
  }

  function renderSite() {
    if (instanceQuery.isLoading || (instanceQuery.data && !siteReady)) {
      return <LoadingState label="正在读取站点资料…" />;
    }
    if (instanceQuery.isError || !instanceQuery.data) {
      return <ErrorState error={instanceQuery.error} onRetry={() => void instanceQuery.refetch()} />;
    }
    return (
      <div>
        <span className="onboarding-kicker">STEP 02 · YOUR SPACE</span>
        <h2>给这个空间起个名字</h2>
        <p className="onboarding-lead">这些信息会出现在登录页、邀请链接和嵌入连接页。保存后立即生效。</p>
        <form id="onboarding-site-form" className="onboarding-form" onSubmit={handleSiteSubmit} noValidate>
          <FormField label="站点名称" htmlFor="onboarding-site-name" required hint="1–100 个字符，例如：星核社区">
            <input
              id="onboarding-site-name"
              className="input"
              value={siteName}
              onChange={(event) => setSiteName(event.target.value)}
              maxLength={100}
              disabled={saving}
              autoComplete="off"
            />
          </FormField>
          <FormField label="一句话介绍" htmlFor="onboarding-site-description" hint="让人一眼知道这里在做什么。">
            <textarea
              id="onboarding-site-description"
              className="textarea"
              value={siteDescription}
              onChange={(event) => setSiteDescription(event.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="例如：团队沟通、反馈与项目协作的自托管空间"
              disabled={saving}
            />
          </FormField>
          <div className="field">
            <div className="field-label">注册方式</div>
            <div className="onboarding-choice-grid" role="radiogroup" aria-label="注册方式">
              {REGISTRATION_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={registration === option.value}
                  className={cx('onboarding-choice', registration === option.value && 'is-selected')}
                  onClick={() => setRegistration(option.value)}
                  disabled={saving}
                >
                  <span className="onboarding-choice-dot" aria-hidden="true" />
                  <span>
                    <strong>{option.title}</strong>
                    <small>{option.description}</small>
                  </span>
                </button>
              ))}
            </div>
            <p className="field-hint">{REGISTRATION_NOTES[registration]}</p>
          </div>
        </form>
      </div>
    );
  }

  function renderInvite() {
    const loading = invitesQuery.isLoading && !generatedInvite;
    return (
      <div>
        <span className="onboarding-kicker">STEP 03 · BRING YOUR PEOPLE</span>
        <h2>邀请你的第一批伙伴</h2>
        <p className="onboarding-lead">生成一条邀请链接，直接发给同事或朋友。邀请码默认 5 次、72 小时有效，之后可在管理后台撤销。</p>
        {loading ? (
          <LoadingState label="正在读取已有邀请码…" compact />
        ) : invitesQuery.isError && !activeInvite ? (
          <ErrorState error={invitesQuery.error} compact onRetry={() => void invitesQuery.refetch()} />
        ) : null}
        {activeInvite ? (
          <div className="onboarding-invite-card">
            <div>
              <span className="onboarding-invite-label">邀请码</span>
              <div className="onboarding-invite-code">
                <code>{activeInvite.code}</code>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Icon name="copy" size={14} />}
                  onClick={() => void copyInviteCode()}
                >
                  复制邀请码
                </Button>
              </div>
            </div>
            <div>
              <span className="onboarding-invite-label">邀请链接</span>
              <div className="onboarding-invite-link">
                <code>{inviteUrl}</code>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Icon name="copy" size={14} />}
                  onClick={() => void copyInviteLink()}
                >
                  复制邀请链接
                </Button>
              </div>
            </div>
            <p className="onboarding-note">
              {activeInvite.expiresAt ? `有效期至 ${formatDateTime(activeInvite.expiresAt)}` : '长期有效'}
              {activeInvite.maxUses ? ` · 最多使用 ${activeInvite.maxUses} 次` : ''}
              {activeInvite.usedCount ? ` · 已使用 ${activeInvite.usedCount} 次` : ''}
            </p>
          </div>
        ) : (
          <div className="onboarding-invite-empty">
            <span className="onboarding-invite-empty-icon"><Icon name="link" size={22} /></span>
            <p>还没有可用的邀请码。点击下方按钮生成第一条。</p>
            <Button
              variant="primary"
              icon={<Icon name="plus" size={16} />}
              loading={pending === 'invite'}
              disabled={saving || savedRegistration === 'closed'}
              onClick={() => void createInvite()}
            >
              生成邀请链接
            </Button>
          </div>
        )}
        <p className="onboarding-note">{REGISTRATION_NOTES[savedRegistration]}</p>
        {savedRegistration === 'closed' && (
          <Button
            variant="secondary"
            onClick={() => {
              clearFeedback();
              setStep(1);
            }}
          >
            返回站点资料修改
          </Button>
        )}
        {activeInvite && (
          <Button
            variant="ghost"
            icon={<Icon name="refresh" size={15} />}
            loading={pending === 'invite'}
            disabled={saving || savedRegistration === 'closed'}
            onClick={() => void createInvite()}
          >
            再生成一条
          </Button>
        )}
        {!activeInvite && !loading && !invitesQuery.isError && savedRegistration !== 'closed' && (
          <p className="onboarding-note">也可以稍后从管理后台的「邀请码」页继续生成。</p>
        )}
      </div>
    );
  }

  function renderWorkspace() {
    const listsLoading = groupsQuery.isLoading || projectsQuery.isLoading;
    return (
      <div>
        <span className="onboarding-kicker">STEP 04 · MAKE IT YOURS</span>
        <h2>建立第一个协作空间</h2>
        <p className="onboarding-lead">群聊适合沟通，项目适合任务与进度。之后还可以把项目绑定到群聊，让任务动态自动播报。</p>
        <div className="onboarding-workspace-grid">
          <section className="onboarding-mini-card">
            <div className="onboarding-mini-card-head">
              <span className="onboarding-feature-icon"><Icon name="users" size={18} /></span>
              <div>
                <h3>群聊</h3>
                <p>建立一个讨论群，把伙伴拉进来。</p>
              </div>
            </div>
            {listsLoading ? (
              <LoadingState compact label="正在读取已有群聊…" />
            ) : groupsQuery.isError ? (
              <ErrorState error={groupsQuery.error} compact onRetry={() => void groupsQuery.refetch()} />
            ) : groups.length > 0 ? (
              <div className="onboarding-existing-list">
                <span className="onboarding-existing-label">已有群聊</span>
                {groups.slice(0, 3).map((group) => (
                  <div key={group.id} className="onboarding-existing-row">
                    <Icon name="users" size={14} />
                    <span>{group.name}</span>
                  </div>
                ))}
                {groups.length > 3 && <span className="muted-text">以及另外 {groups.length - 3} 个</span>}
              </div>
            ) : null}
            <form className="onboarding-create-form" onSubmit={createGroup} noValidate>
              <FormField label="新群聊名称" htmlFor="onboarding-group-name">
                <input
                  id="onboarding-group-name"
                  className="input"
                  value={groupName}
                  onChange={(event) => setGroupName(event.target.value)}
                  maxLength={80}
                  placeholder="例如：产品研发"
                  disabled={saving}
                />
              </FormField>
              <Button
                variant="primary"
                type="submit"
                loading={pending === 'group'}
                disabled={saving}
                icon={<Icon name="plus" size={15} />}
              >
                创建群聊
              </Button>
            </form>
          </section>
          <section className="onboarding-mini-card">
            <div className="onboarding-mini-card-head">
              <span className="onboarding-feature-icon"><Icon name="projects" size={18} /></span>
              <div>
                <h3>项目</h3>
                <p>用看板分配任务、跟进进度。</p>
              </div>
            </div>
            {listsLoading ? (
              <LoadingState compact label="正在读取已有项目…" />
            ) : projectsQuery.isError ? (
              <ErrorState error={projectsQuery.error} compact onRetry={() => void projectsQuery.refetch()} />
            ) : projects.length > 0 ? (
              <div className="onboarding-existing-list">
                <span className="onboarding-existing-label">已有项目</span>
                {projects.slice(0, 3).map((project) => (
                  <div key={project.id} className="onboarding-existing-row">
                    <Icon name="projects" size={14} />
                    <span>{project.name}</span>
                  </div>
                ))}
                {projects.length > 3 && <span className="muted-text">以及另外 {projects.length - 3} 个</span>}
              </div>
            ) : null}
            <form className="onboarding-create-form" onSubmit={createProject} noValidate>
              <FormField label="新项目名称" htmlFor="onboarding-project-name">
                <input
                  id="onboarding-project-name"
                  className="input"
                  value={projectName}
                  onChange={(event) => setProjectName(event.target.value)}
                  maxLength={80}
                  placeholder="例如：官网改版"
                  disabled={saving}
                />
              </FormField>
              <Button
                variant="secondary"
                type="submit"
                loading={pending === 'project'}
                disabled={saving}
                icon={<Icon name="plus" size={15} />}
              >
                创建项目
              </Button>
            </form>
          </section>
        </div>
        <p className="onboarding-note">也可以跳过这一步，之后从「协作」页面创建项目和绑定群聊。</p>
      </div>
    );
  }

  function renderLaunch() {
    const httpsReady = Boolean(instanceQuery.data?.url.startsWith('https://'));
    return (
      <div>
        <span className="onboarding-kicker">STEP 05 · GO LIVE</span>
        <h2>上线前，再完成这两件事</h2>
        <p className="onboarding-lead">基础空间已经就绪。想让桌面客户端、实时通知和通话也完整工作，建议接入 HTTPS 域名。</p>
        <div className="onboarding-launch-grid">
          <section className="onboarding-launch-card">
            <span className="onboarding-card-icon"><Icon name="bot" size={21} /></span>
            <h3>机器人</h3>
            <p>为个人助理、设置助手或独立机器人创建账号和 scope 令牌。</p>
            <div className="onboarding-endpoint">
              <span>MCP</span>
              <code>{mcpUrl || `${appUrl('').replace(/\/$/, '')}/mcp`}</code>
            </div>
            <p className="onboarding-note">完成后从左侧「机器人」配置，或阅读仓库中的 Agent 接入指南。</p>
          </section>
          <section className="onboarding-launch-card">
            <span className="onboarding-card-icon"><Icon name="globe" size={21} /></span>
            <h3>自己的域名与 HTTPS</h3>
            <p>推荐使用 Cloudflare Tunnel，把 <code>https://你的域名</code> 指向本机 Hearth，不需要开放新的入站端口。</p>
            <div className="onboarding-current-url">
              <span className="onboarding-current-url-dot" data-ready={httpsReady} />
              <code>{instanceQuery.data?.url || appUrl('')}</code>
            </div>
            <Link to="/guide/cloudflare" target="_blank" rel="noreferrer" className="onboarding-guide-link">
              打开 Cloudflare 上线指南
              <Icon name="chevron-right" size={15} />
            </Link>
          </section>
        </div>
        <div className="onboarding-checklist">
          <strong>最后一眼</strong>
          <div className="onboarding-check-row">
            <span className="onboarding-check"><Icon name="check" size={13} /></span>
            <span>站点名称与注册方式已就绪</span>
          </div>
          <div className={cx('onboarding-check-row', groups.length === 0 && 'is-pending')}>
            <span className="onboarding-check"><Icon name={groups.length > 0 ? 'check' : 'minus'} size={13} /></span>
            <span>{groups.length > 0 ? '已有群聊，可以开始交流' : '还没有群聊，可以在上一步创建'}</span>
          </div>
          <div className={cx('onboarding-check-row', !httpsReady && 'is-pending')}>
            <span className="onboarding-check"><Icon name={httpsReady ? 'check' : 'globe'} size={13} /></span>
            <span>{httpsReady ? '已通过 HTTPS 访问' : '当前仍是 HTTP，接入域名后即可满足桌面端与通话的 HTTPS 前提'}</span>
          </div>
        </div>
        <p className="onboarding-note">点击完成后，随时可以从左侧「新手向导」重新查看这份清单。</p>
      </div>
    );
  }

  function renderProfile() {
    return (
      <div>
        <span className="onboarding-kicker">STEP 02 · INTRODUCE YOURSELF</span>
        <h2>让大家认识你</h2>
        <p className="onboarding-lead">你的显示名称会出现在消息、帖子、反馈和项目任务里。</p>
        <form id="onboarding-profile-form" className="onboarding-form" onSubmit={handleProfileSubmit} noValidate>
          <div className="onboarding-profile-preview">
            <Avatar name={profileName || currentUser.username} src={currentUser.avatar} size={64} />
            <div>
              <strong>{profileName || currentUser.username}</strong>
              <span>@{currentUser.username}</span>
            </div>
          </div>
          <FormField label="显示名称" htmlFor="onboarding-profile-name" required hint="1–60 个字符。">
            <input
              id="onboarding-profile-name"
              className="input"
              value={profileName}
              onChange={(event) => setProfileName(event.target.value)}
              maxLength={60}
              disabled={saving}
              autoComplete="name"
            />
          </FormField>
          <FormField label="个人简介" htmlFor="onboarding-profile-bio" hint="一句话介绍你自己或你负责的方向。">
            <textarea
              id="onboarding-profile-bio"
              className="textarea"
              value={profileBio}
              onChange={(event) => setProfileBio(event.target.value)}
              maxLength={500}
              rows={3}
              placeholder="例如：负责前端与设计，喜欢把复杂问题变简单。"
              disabled={saving}
            />
          </FormField>
        </form>
      </div>
    );
  }

  function renderExplore() {
    const items = [
      { icon: 'chat', title: '消息', text: '群聊、私聊和实时通知都在这里。' },
      { icon: 'feedback', title: '社区反馈', text: '提问题、提建议，参与投票和讨论。' },
      { icon: 'forum', title: '论坛', text: '分享经验，浏览公告和版本发布。' },
      { icon: 'projects', title: '协作', text: '查看项目看板，认领或创建任务。' },
    ];
    return (
      <div>
        <span className="onboarding-kicker">STEP 03 · LOOK AROUND</span>
        <h2>这里可以做些什么</h2>
        <p className="onboarding-lead">点击完成后从左边的导航进入；如果你还没加入群聊或项目，可以先去「消息」看看。</p>
        <div className="onboarding-explore-grid">
          {items.map((item) => (
            <div className="onboarding-explore-card" key={item.title}>
              <span className="onboarding-feature-icon"><Icon name={item.icon} size={19} /></span>
              <strong>{item.title}</strong>
              <p>{item.text}</p>
            </div>
          ))}
        </div>
        <p className="onboarding-note">管理员可以在「管理后台」配置注册方式、邀请码、站点设置和嵌入连接页。</p>
      </div>
    );
  }

  function renderStep() {
    switch (stepKey) {
      case 'welcome':
        return renderWelcome();
      case 'site':
        return renderSite();
      case 'invite':
        return renderInvite();
      case 'workspace':
        return renderWorkspace();
      case 'launch':
        return renderLaunch();
      case 'profile':
        return renderProfile();
      case 'explore':
        return renderExplore();
    }
  }

  return (
    <div className="page onboarding-page">
      <div className="onboarding-topline">
        <div className="onboarding-topline-brand">
          <img src={appUrl('brand/hearth-icon.svg')} alt="" />
          <span>Hearth</span>
          <span className="onboarding-badge">新手向导</span>
        </div>
        <Button variant="ghost" size="sm" disabled={saving} onClick={skip}>
          {onboardingQuery.data?.completed ? '返回 Hearth' : isAdmin ? '跳过初始化' : '先逛逛'}
        </Button>
      </div>

      <div className="onboarding-shell">
        <aside className="onboarding-rail" aria-label="新手向导步骤">
          <div className="onboarding-rail-head">
            <span className="onboarding-kicker">FIRST RUN</span>
            <strong>{isAdmin ? '把 Hearth 布置好' : '欢迎来到 Hearth'}</strong>
            <p>{isAdmin ? '按顺序完成，只需要几分钟。' : '认识这里，从第一条消息开始。'}</p>
          </div>
          <ol className="onboarding-steps">
            {steps.map((item, index) => {
              const done = index < safeStep;
              const active = index === safeStep;
              return (
                <li
                  key={item.key}
                  className={cx('onboarding-step', active && 'is-active', done && 'is-done')}
                  aria-current={active ? 'step' : undefined}
                >
                  <span className="onboarding-step-number">
                    {done ? <Icon name="check" size={13} /> : String(index + 1).padStart(2, '0')}
                  </span>
                  <span className="onboarding-step-copy">
                    <strong>{item.label}</strong>
                    <small>{item.short}</small>
                  </span>
                </li>
              );
            })}
          </ol>
          <div className="onboarding-progress" aria-hidden="true">
            <span style={{ width: `${progress}%` }} />
          </div>
          <p className="onboarding-rail-foot">退出后，仍可从左侧「新手向导」重新打开。</p>
        </aside>

        <section className="onboarding-panel" aria-label={currentStep.label}>
          <div className="onboarding-panel-body">{renderStep()}</div>
          {actionError && (
            <div className="form-error-banner onboarding-error" role="alert">
              <Icon name="alert" size={17} />
              <span>{actionError}</span>
            </div>
          )}
          <footer className="onboarding-footer">
            {safeStep > 0 ? (
              <Button
                variant="ghost"
                onClick={goBack}
                disabled={saving}
                icon={<Icon name="chevron-left" size={15} />}
              >
                上一步
              </Button>
            ) : (
              <span />
            )}
            {primaryButton()}
          </footer>
        </section>
      </div>
    </div>
  );
}
