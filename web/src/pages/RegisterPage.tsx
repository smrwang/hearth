import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { EmailCodeResponse, RegisterResponse } from '../types';
import { api, ApiError } from '../lib/api';
import { useInstance } from '../lib/useInstance';
import { registrationModeLabel } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { AuthLayout } from '../components/AuthLayout';
import { Button } from '../components/Button';
import { ErrorState, LoadingState } from '../components/States';
import { FormField } from '../components/FormField';
import { Icon } from '../components/Icon';

const USERNAME_PATTERN = /^[a-z0-9_.-]{3,32}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function registerErrorMessage(error: unknown) {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'invite_required':
        return '该服务器需要邀请码，请填写邀请码后再试。';
      case 'invite_invalid':
        return '邀请码无效、已被使用或已过期。';
      case 'registration_closed':
        return '该服务器已关闭注册。';
      case 'username_taken':
        return '这个用户名已被占用，请换一个。';
      case 'email_taken':
        return '这个邮箱已注册，请直接登录或使用找回密码。';
      case 'request_pending':
        return '这个邮箱已有待审核的注册申请，请等待管理员处理。';
      case 'email_required':
        return '请填写邮箱并完成邮箱验证。';
      case 'email_code_required':
        return '请输入邮箱验证码。';
      case 'email_code_invalid':
        return '邮箱验证码不正确或已过期，请重新获取。';
      case 'email_unavailable':
        return '服务器尚未配置邮箱服务，请联系管理员。';
      case 'email_send_failed':
        return '验证码邮件发送失败，请稍后重试或联系管理员。';
      case 'email_code_cooldown':
      case 'email_code_rate_limited':
      case 'rate_limited':
        return error.message || '请求过于频繁，请稍后再试。';
      default:
        break;
    }
    if (error.status === 400) return error.message || '提交的信息有误，请检查后重试。';
    return error.message || '注册失败，请稍后重试。';
  }
  if (error instanceof Error && error.message) return error.message;
  return '注册失败，请检查网络后重试。';
}

function emailCodeErrorMessage(error: unknown) {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'email_taken':
        return '这个邮箱已注册，请直接登录或使用找回密码。';
      case 'request_pending':
        return '这个邮箱已有待审核的注册申请，请等待管理员处理。';
      case 'registration_closed':
        return '当前服务器已关闭注册。';
      case 'email_unavailable':
        return '服务器尚未配置邮箱服务，请联系管理员。';
      case 'email_send_failed':
        return '验证码邮件发送失败，请稍后重试或联系管理员。';
      case 'email_code_cooldown':
      case 'email_code_rate_limited':
      case 'rate_limited':
        return error.message || '请求过于频繁，请稍后再试。';
      default:
        break;
    }
    return error.message || '验证码发送失败，请稍后重试。';
  }
  if (error instanceof Error && error.message) return error.message;
  return '验证码发送失败，请检查网络后重试。';
}

export function RegisterPage() {
  const { establishSession } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [codeSending, setCodeSending] = useState(false);
  const [codeCooldown, setCodeCooldown] = useState(0);
  const [codeSent, setCodeSent] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [inviteCode, setInviteCode] = useState(searchParams.get('invite') || '');
  const inviteFromLink = (searchParams.get('invite') || '').trim();
  const quickMode = Boolean(inviteFromLink);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [pendingMessage, setPendingMessage] = useState('');

  useEffect(() => {
    const invited = searchParams.get('invite');
    if (invited) setInviteCode(invited);
  }, [searchParams]);

  useEffect(() => {
    if (codeCooldown <= 0) return;
    const timer = window.setTimeout(() => setCodeCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [codeCooldown]);

  const {
    data: instance,
    isError,
    error: instanceError,
    refetch,
  } = useInstance();

  function handleEmailChange(value: string) {
    setEmail(value);
    setEmailCode('');
    setCodeSent('');
    setCodeCooldown(0);
  }

  async function handleSendCode() {
    setError('');
    setCodeSent('');
    const normalized = email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(normalized)) {
      setError('请输入正确的邮箱地址后再获取验证码。');
      return;
    }
    setCodeSending(true);
    try {
      const response = await api.post<EmailCodeResponse>(
        '/auth/email-code',
        { email: normalized, purpose: 'register' },
        { auth: false, silent: true },
      );
      setCodeSent(`验证码已发送至 ${normalized}，请在 10 分钟内填写。`);
      setCodeCooldown(response.resendAfterSeconds || 60);
    } catch (submitError) {
      setError(emailCodeErrorMessage(submitError));
    } finally {
      setCodeSending(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    const normalizedUsername = username.trim().toLowerCase();
    if (!quickMode && !USERNAME_PATTERN.test(normalizedUsername)) {
      setError('用户名需为 3–32 位小写字母、数字、下划线、点或连字符。');
      return;
    }
    if (!displayName.trim()) {
      setError('请填写显示名称。');
      return;
    }
    const smtpRequired = Boolean(instance?.emailRequired) && !quickMode;
    if (!quickMode && email.trim() && !EMAIL_PATTERN.test(email.trim().toLowerCase())) {
      setError('邮箱格式不正确，请检查后重试。');
      return;
    }
    if (smtpRequired && instance && !instance.emailEnabled) {
      setError('管理员已开启邮箱验证，但邮箱发信服务暂不可用，请稍后重试或联系管理员。');
      return;
    }
    if (smtpRequired && !email.trim()) {
      setError('请填写邮箱并完成邮箱验证。');
      return;
    }
    if (smtpRequired && !/^\d{6}$/.test(emailCode.trim())) {
      setError('请输入 6 位邮箱验证码。');
      return;
    }
    if (password.length < 8) {
      setError('密码至少需要 8 位字符。');
      return;
    }
    if (!quickMode && password !== confirmPassword) {
      setError('两次输入的密码不一致。');
      return;
    }
    if (!quickMode && (instance?.registration === 'invite' || Boolean(instance?.inviteRequired)) && !inviteCode.trim()) {
      setError('请填写邀请码。');
      return;
    }

    setSubmitting(true);
    try {
      const response = await api.post<RegisterResponse>(
        '/auth/register',
        {
          username: quickMode ? undefined : normalizedUsername,
          email: quickMode ? undefined : email.trim().toLowerCase() || undefined,
          emailCode: quickMode ? undefined : email.trim() ? emailCode.trim() : undefined,
          password,
          displayName: displayName.trim(),
          inviteCode: inviteCode.trim() || undefined,
        },
        { auth: false, silent: true },
      );
      if ('pending' in response && response.pending) {
        setPendingMessage(response.message || '注册申请已提交，请等待管理员审核。');
        return;
      }
      if ('accessToken' in response) {
        establishSession(response);
        navigate('/chat', { replace: true });
      }
    } catch (submitError) {
      setError(registerErrorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  }

  const footer = (
    <span>
      已有账号？ <Link to="/login">返回登录</Link>
    </span>
  );

  if (pendingMessage) {
    return (
      <AuthLayout title="申请已提交" subtitle="管理员审核通过后，你就可以登录并加入社区。" footer={footer}>
        <div className="auth-result">
          <span className="auth-result-icon is-pending">
            <Icon name="clock" size={28} />
          </span>
          <h3>等待管理员审核</h3>
          <p>{pendingMessage}</p>
          <Button variant="primary" size="lg" block onClick={() => navigate('/login')}>
            返回登录页
          </Button>
        </div>
      </AuthLayout>
    );
  }

  if (isError) {
    return (
      <AuthLayout title="创建账号" subtitle="先读取服务器注册信息。" footer={footer}>
        <ErrorState error={instanceError} onRetry={() => void refetch()} />
      </AuthLayout>
    );
  }

  if (!instance) {
    return (
      <AuthLayout title="创建账号" subtitle="正在读取服务器配置…" footer={footer}>
        <LoadingState label="正在读取注册配置…" />
      </AuthLayout>
    );
  }

  if (!quickMode && instance.emailRequired && !instance.emailEnabled) {
    return (
      <AuthLayout title="邮箱验证暂不可用" subtitle="站点要求验证邮箱后才能注册。" footer={footer}>
        <div className="auth-result">
          <span className="auth-result-icon is-closed">
            <Icon name="lock" size={28} />
          </span>
          <h3>发信服务未就绪</h3>
          <p>管理员已开启邮箱验证，但当前无法发送验证码。请稍后重试或联系管理员。</p>
          <Button variant="primary" size="lg" block onClick={() => navigate('/login')}>
            返回登录
          </Button>
        </div>
      </AuthLayout>
    );
  }

  if (instance.registration === 'closed') {
    return (
      <AuthLayout title="注册已关闭" subtitle="当前服务器暂时不开放新账号注册。" footer={footer}>
        <div className="auth-result">
          <span className="auth-result-icon is-closed">
            <Icon name="lock" size={28} />
          </span>
          <h3>暂不接受新注册</h3>
          <p>如果已有账号，可以直接登录；如需访问权限，请联系服务器管理员。</p>
          <Button variant="primary" size="lg" block onClick={() => navigate('/login')}>
            前往登录
          </Button>
        </div>
      </AuthLayout>
    );
  }

  const mode = instance.registration;
  const emailRequired = Boolean(instance.emailRequired);
  const needsEmailVerification = emailRequired && Boolean(instance.emailEnabled);
  const needsInvite = mode === 'invite' || Boolean(instance.inviteRequired) || Boolean(searchParams.get('invite'));

  return (
    <AuthLayout
      title={quickMode ? '快速注册' : '创建账号'}
      subtitle={
        quickMode
          ? '邀请已确认，填写显示名称和密码即可加入。'
          : mode === 'approval'
            ? '填写资料提交申请，管理员审核通过后即可登录。'
            : mode === 'invite'
              ? '使用邀请码加入这个社区。'
              : '加入 Hearth，开始沟通与协作。'
      }
      footer={footer}
    >
      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <div className="auth-mode-note">
          <Icon name="info" size={16} />
          <span>
            {quickMode
              ? `${instance.name || 'Hearth'} · 邀请链接已确认，用户名将自动生成。`
              : `${instance.name || 'Hearth'} · 注册方式：${registrationModeLabel(mode)}${mode === 'invite' ? '，需要有效邀请码。' : mode === 'approval' ? '，提交后等待审核。' : '，注册后可直接使用。'}`}
          </span>
        </div>

        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}

        <div className="auth-form-row">
          {!quickMode && (
            <FormField label="用户名" htmlFor="register-username" required hint="3–32 位小写字母、数字、_ . -">
              <input
                id="register-username"
                className="input"
                value={username}
                onChange={(event) => setUsername(event.target.value.toLowerCase())}
                placeholder="例如 xiaoming"
                autoComplete="username"
                autoCapitalize="none"
                disabled={submitting}
                autoFocus
              />
            </FormField>
          )}
          <FormField label="显示名称" htmlFor="register-display-name" required>
            <input
              id="register-display-name"
              className="input"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="其他人看到的名字"
              autoComplete="nickname"
              disabled={submitting}
            />
          </FormField>
        </div>

        {!quickMode && (
        <FormField
          label="邮箱"
          htmlFor="register-email"
          required={emailRequired}
          hint={emailRequired ? '必填，用于注册验证、登录、找回密码与接收通知。' : '可选，用于找回密码与接收通知。'}
        >
          <input
            id="register-email"
            className="input"
            type="email"
            value={email}
            onChange={(event) => handleEmailChange(event.target.value)}
            placeholder="name@example.com"
            autoComplete="email"
            disabled={submitting}
          />
        </FormField>

        )}

        {!quickMode && needsEmailVerification && (
          <FormField label="邮箱验证码" htmlFor="register-email-code" required hint="验证码 10 分钟内有效。">
            <div className="input-code-row">
              <input
                id="register-email-code"
                className="input"
                inputMode="numeric"
                maxLength={6}
                value={emailCode}
                onChange={(event) => setEmailCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="6 位验证码"
                autoComplete="one-time-code"
                disabled={submitting}
              />
              <Button
                id="send-register-email-code"
                variant="secondary"
                loading={codeSending}
                disabled={submitting || codeCooldown > 0}
                onClick={() => void handleSendCode()}
              >
                {codeCooldown > 0 ? `重新发送 ${codeCooldown}s` : '发送验证码'}
              </Button>
            </div>
            {codeSent && <p className="field-hint auth-success-note" role="status">{codeSent}</p>}
          </FormField>
        )}

        {!quickMode && needsInvite && (
          <FormField label="邀请码" htmlFor="register-invite" required={mode === 'invite' || Boolean(instance.inviteRequired)}>
            <input
              id="register-invite"
              className="input"
              value={inviteCode}
              onChange={(event) => setInviteCode(event.target.value)}
              placeholder="输入管理员提供的邀请码"
              autoComplete="off"
              disabled={submitting}
            />
            {searchParams.get('invite') && inviteCode === searchParams.get('invite') && (
              <p className="field-hint auth-success-note" role="status">
                已从邀请链接自动填入邀请码，直接完成注册即可。
              </p>
            )}
          </FormField>
        )}

        <div className="auth-form-row">
          <FormField label="密码" htmlFor="register-password" required hint="至少 8 位字符。">
            <div className="input-affix-wrap">
              <input
                id="register-password"
                className="input input-with-affix"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="设置登录密码"
                autoComplete="new-password"
                disabled={submitting}
              />
              <button
                type="button"
                className="input-affix-btn"
                onClick={() => setShowPassword((current) => !current)}
                aria-label={showPassword ? '隐藏密码' : '显示密码'}
                tabIndex={-1}
              >
                <Icon name={showPassword ? 'eye-off' : 'eye'} size={18} />
              </button>
            </div>
          </FormField>
          {!quickMode && (
            <FormField label="确认密码" htmlFor="register-confirm-password" required>
              <input
                id="register-confirm-password"
                className="input"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="再次输入密码"
                autoComplete="new-password"
                disabled={submitting}
              />
            </FormField>
          )}
        </div>

        <Button type="submit" variant="primary" size="lg" block loading={submitting}>
          {submitting ? '正在提交…' : mode === 'approval' ? '提交注册申请' : quickMode ? '快速注册' : '创建账号'}
        </Button>
      </form>
    </AuthLayout>
  );
}
