import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Attachment, NotificationPrefs, User } from '../types';
import { api, ApiError } from '../lib/api';
import { formatDateTime, userRoleLabels } from '../lib/format';
import { toast } from '../lib/toast';
import { useAuth } from '../context/AuthContext';
import { Avatar } from '../components/Avatar';
import { AvatarCropper } from '../components/AvatarCropper';
import { Button } from '../components/Button';
import { useConfirm } from '../components/ConfirmProvider';
import { FormField, Segmented, Switch } from '../components/FormField';
import { Icon } from '../components/Icon';
import { ErrorState, LoadingState } from '../components/States';
import { readThemePreference, setThemePreference, type ThemePreference } from '../lib/theme';

const PREF_LABELS: Array<{ key: keyof NotificationPrefs; label: string; description: string }> = [
  { key: 'mentions', label: '提及我的消息', description: '有人在消息或回复中提到我时通知我。' },
  { key: 'directMessages', label: '私信', description: '收到新的私信时通知我。' },
  { key: 'groupMessages', label: '群聊消息', description: '群聊中有新消息时通知我。' },
  { key: 'tasks', label: '任务动态', description: '任务分配、更新等与我相关的动态。' },
  { key: 'feedback', label: '反馈动态', description: '我提交的反馈有新进展时通知我。' },
  { key: 'announcements', label: '公告与版本', description: '站点发布公告或新版本时通知我。' },
];

export function SettingsPage() {
  const { user, updateUser, signOut } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const nativeBridge = window.hearthShell || window.HearthShell;

  async function sendTestNotification() {
    if (nativeBridge?.notify) {
      nativeBridge.notify(
        'Hearth 通知测试',
        '如果你看到这条系统通知，说明客户端通知链路正常。',
        '/notifications',
      );
      toast('已请求客户端发送测试通知', 'success');
      return;
    }
    if (typeof Notification === 'undefined') {
      toast('当前环境不支持系统通知', 'error');
      return;
    }
    try {
      if (Notification.permission === 'default') await Notification.requestPermission();
      if (Notification.permission !== 'granted') {
        toast('浏览器未允许通知，请在站点设置中开启。', 'error');
        return;
      }
      new Notification('Hearth 通知测试', {
        body: '如果你看到这条系统通知，说明浏览器通知正常。',
      });
      toast('已发送测试通知', 'success');
    } catch {
      toast('发送测试通知失败，请检查通知权限。', 'error');
    }
  }

  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [avatarAttachments, setAvatarAttachments] = useState<Attachment[]>([]);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarCropFile, setAvatarCropFile] = useState<File | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState('');

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  const [prefsSaving, setPrefsSaving] = useState<keyof NotificationPrefs | null>(null);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(() => readThemePreference());

  const prefsQuery = useQuery<NotificationPrefs>({
    queryKey: ['me', 'preferences'],
    queryFn: () => api.get<NotificationPrefs>('/me/preferences', { silent: true }),
    staleTime: 30 * 1000,
  });

  if (!user) return null;

  const avatarPreview = avatarAttachments[0]?.url || user.avatar;

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    setProfileError('');
    if (!displayName.trim()) {
      setProfileError('请填写显示名称。');
      return;
    }
    setProfileSaving(true);
    try {
      const updated = await api.patch<User>('/auth/me', {
        displayName: displayName.trim(),
        bio: bio.trim(),
        ...(avatarAttachments[0] ? { avatar: avatarAttachments[0].url } : {}),
      });
      updateUser(updated);
      setAvatarAttachments([]);
      toast('个人资料已保存', 'success');
    } catch (saveError) {
      setProfileError(saveError instanceof ApiError ? saveError.message : '保存失败，请稍后重试。');
    } finally {
      setProfileSaving(false);
    }
  }

  async function changePassword(event: FormEvent) {
    event.preventDefault();
    setPasswordError('');
    if (!oldPassword) {
      setPasswordError('请输入当前密码。');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('新密码至少需要 8 位。');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('两次输入的新密码不一致。');
      return;
    }
    setPasswordSaving(true);
    try {
      await api.post('/auth/change-password', { oldPassword, newPassword });
      toast('密码已修改', 'success');
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (saveError) {
      setPasswordError(saveError instanceof ApiError ? saveError.message : '修改密码失败，请稍后重试。');
    } finally {
      setPasswordSaving(false);
    }
  }

  async function togglePreference(key: keyof NotificationPrefs, value: boolean) {
    const current = prefsQuery.data;
    if (!current) return;
    const next = { ...current, [key]: value };
    setPrefsSaving(key);
    queryClient.setQueryData(['me', 'preferences'], next);
    try {
      const saved = await api.patch<NotificationPrefs>('/me/preferences', next, { silent: true });
      queryClient.setQueryData(['me', 'preferences'], saved || next);
    } catch (saveError) {
      queryClient.setQueryData(['me', 'preferences'], current);
      toast(saveError instanceof ApiError ? saveError.message : '通知偏好保存失败，请稍后重试。', 'error');
    } finally {
      setPrefsSaving(null);
    }
  }

  function changeTheme(next: ThemePreference) {
    setThemePreferenceState(next);
    setThemePreference(next);
  }

  async function handleLogout() {
    const confirmed = await confirm({
      title: '退出登录',
      message: '确认退出当前账号？',
      confirmText: '退出登录',
      danger: true,
    });
    if (!confirmed) return;
    setLogoutBusy(true);
    try {
      await signOut();
      navigate('/login', { replace: true });
    } finally {
      setLogoutBusy(false);
    }
  }

  async function handleAvatarCropped(file: File) {
    setAvatarUploading(true);
    try {
      const uploaded = await api.upload<Attachment>(file);
      setAvatarAttachments([uploaded]);
      setAvatarCropFile(null);
      toast('头像已裁剪并上传，点击保存资料后生效。', 'success');
    } catch {
      /* API 层已经提示错误，保留裁剪弹窗重试。 */
    } finally {
      setAvatarUploading(false);
    }
  }

  return (
    <div className="page settings-page">
      <div className="page-heading">
        <div>
          <h1>个人设置</h1>
          <p>管理你的个人资料、登录密码和通知偏好。</p>
        </div>
      </div>

      <div className="settings-grid">
        <section className="panel settings-profile-panel">
          <div className="section-heading">
            <h2>个人资料</h2>
            <span className={user.role === 'admin' ? 'tag tag-brand' : 'tag'}>
              {userRoleLabels[user.role] || user.role}
            </span>
          </div>
          <form className="settings-profile-form" onSubmit={saveProfile} noValidate>
            {profileError && (
              <div className="form-error-banner" role="alert">
                <Icon name="alert" size={17} />
                <span>{profileError}</span>
              </div>
            )}
            <div className="profile-avatar-row">
              <Avatar name={user.displayName || user.username} src={avatarPreview} size={76} />
              <div className="profile-avatar-copy">
                <strong>头像</strong>
                <span>支持 JPG、PNG、WebP 等图片。选图后可拖动方框裁剪，再保存资料。</span>
                <div className="avatar-crop-picker">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Icon name="image" size={15} />}
                    disabled={profileSaving || avatarUploading}
                    loading={avatarUploading}
                    onClick={() => avatarInputRef.current?.click()}
                  >
                    {avatarUploading ? '正在上传头像…' : '选择图片并裁剪'}
                  </Button>
                  <input
                    ref={avatarInputRef}
                    className="visually-hidden"
                    type="file"
                    accept="image/*"
                    tabIndex={-1}
                    onChange={(event) => {
                      const picked = event.target.files?.[0];
                      if (picked) {
                        if (!picked.type.startsWith('image/')) {
                          toast('请选择图片文件。', 'error');
                        } else {
                          setAvatarCropFile(picked);
                        }
                      }
                      event.target.value = '';
                    }}
                  />
                  {avatarAttachments[0] && (
                    <span className="field-hint">已生成新头像，点击保存资料后生效。</span>
                  )}
                </div>
              </div>
            </div>
            <FormField label="显示名称" htmlFor="settings-display-name" required>
              <input
                id="settings-display-name"
                className="input"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                maxLength={60}
                disabled={profileSaving}
              />
            </FormField>
            <FormField label="个人简介" htmlFor="settings-bio" hint="会显示在个人资料卡上。">
              <textarea
                id="settings-bio"
                className="textarea"
                rows={4}
                value={bio}
                onChange={(event) => setBio(event.target.value)}
                maxLength={500}
                placeholder="介绍一下你自己…"
                disabled={profileSaving}
              />
            </FormField>
            <dl className="settings-account-meta">
              <div>
                <dt>用户名</dt>
                <dd>@{user.username}</dd>
              </div>
              <div>
                <dt>加入时间</dt>
                <dd>{formatDateTime(user.createdAt)}</dd>
              </div>
              {user.email && (
                <div>
                  <dt>邮箱</dt>
                  <dd>{user.email}</dd>
                </div>
              )}
            </dl>
            <div className="form-actions">
              <Button variant="primary" type="submit" loading={profileSaving} disabled={avatarUploading}>
                保存资料
              </Button>
            </div>
          </form>
        </section>

        <div className="settings-side-column">
          <section className="panel settings-appearance-panel">
            <div className="section-heading">
              <h2>外观</h2>
            </div>
            <Segmented<ThemePreference>
              value={themePreference}
              onChange={changeTheme}
              options={[
                { value: 'system', label: '跟随系统' },
                { value: 'light', label: '浅色' },
                { value: 'dark', label: '深色' },
              ]}
            />
            <p className="muted-text">切换立即生效，并保存在当前设备。</p>
          </section>

          <section className="panel settings-preferences-panel">
            <div className="section-heading">
              <h2>通知偏好</h2>
            </div>
            {prefsQuery.isLoading ? (
              <LoadingState compact label="正在加载通知偏好…" />
            ) : prefsQuery.isError || !prefsQuery.data ? (
              <ErrorState error={prefsQuery.error} compact onRetry={() => void prefsQuery.refetch()} />
            ) : (
              <div className="settings-prefs">
                {PREF_LABELS.map((item) => (
                  <Switch
                    key={item.key}
                    checked={Boolean(prefsQuery.data?.[item.key])}
                    onChange={(value) => void togglePreference(item.key, value)}
                    label={item.label}
                    description={item.description}
                    disabled={prefsQuery.isFetching || prefsSaving === item.key}
                  />
                ))}
              </div>
            )}
          </section>

          <section className="panel">
            <div className="section-heading">
              <h2>通知测试</h2>
              <Icon name="bell" size={18} />
            </div>
            <p className="muted-text">
              {nativeBridge?.notify
                ? '发送一条本地系统通知，确认当前客户端的通知权限与展示是否正常。'
                : '网页端需要浏览器允许通知，点击按钮会请求权限并发送一条测试通知。'}
            </p>
            <div className="inline-actions">
              <Button
                variant="secondary"
                size="sm"
                icon={<Icon name="bell" size={15} />}
                onClick={() => void sendTestNotification()}
              >
                发送测试通知
              </Button>
            </div>
          </section>

          <section className="panel settings-password-panel">
            <div className="section-heading">
              <h2>修改密码</h2>
            </div>
            <form className="form-stack" onSubmit={changePassword} noValidate>
              {passwordError && (
                <div className="form-error-banner" role="alert">
                  <Icon name="alert" size={17} />
                  <span>{passwordError}</span>
                </div>
              )}
              <FormField label="当前密码" htmlFor="settings-old-password" required>
                <input
                  id="settings-old-password"
                  className="input"
                  type="password"
                  value={oldPassword}
                  onChange={(event) => setOldPassword(event.target.value)}
                  autoComplete="current-password"
                  disabled={passwordSaving}
                />
              </FormField>
              <FormField label="新密码" htmlFor="settings-new-password" required hint="至少 8 位。">
                <input
                  id="settings-new-password"
                  className="input"
                  type="password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  autoComplete="new-password"
                  disabled={passwordSaving}
                />
              </FormField>
              <FormField label="确认新密码" htmlFor="settings-confirm-password" required>
                <input
                  id="settings-confirm-password"
                  className="input"
                  type="password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                  disabled={passwordSaving}
                />
              </FormField>
              <div className="form-actions">
                <Button variant="secondary" type="submit" loading={passwordSaving}>
                  更新密码
                </Button>
              </div>
            </form>
          </section>

          <section className="panel">
            <div className="section-heading">
              <h2>上线与域名</h2>
            </div>
            <p className="muted-text">查看用自己的域名和 HTTPS 发布 Hearth 的步骤。</p>
            <div className="inline-actions">
              <Link to="/guide/cloudflare" className="btn btn-ghost btn-sm">
                <Icon name="globe" size={15} />
                <span className="btn-label">域名上线指南</span>
              </Link>
            </div>
          </section>

          <section className="panel settings-danger-panel">
            <div className="section-heading">
              <h2>会话</h2>
            </div>
            <p className="muted-text">退出后，当前设备需要重新登录才能访问你的会话。</p>
            <Button
              variant="danger"
              icon={<Icon name="logout" size={16} />}
              loading={logoutBusy}
              onClick={() => void handleLogout()}
            >
              退出登录
            </Button>
          </section>
        </div>
      </div>
      <AvatarCropper
        file={avatarCropFile}
        busy={avatarUploading}
        onCancel={() => setAvatarCropFile(null)}
        onConfirm={handleAvatarCropped}
      />
    </div>
  );
}
