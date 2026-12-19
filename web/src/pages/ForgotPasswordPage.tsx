import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { EmailCodeResponse } from '../types';
import { api, ApiError } from '../lib/api';
import { useInstance } from '../lib/useInstance';
import { AuthLayout } from '../components/AuthLayout';
import { Button } from '../components/Button';
import { FormField } from '../components/FormField';
import { Icon } from '../components/Icon';
import { ErrorState, LoadingState } from '../components/States';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function resetErrorMessage(error: unknown) {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'email_code_invalid':
        return '验证码不正确、已过期，或邮箱尚未注册。请重新获取验证码。';
      case 'invalid_password':
        return error.message || '密码至少需要 8 位字符。';
      case 'email_unavailable':
        return '服务器尚未配置邮箱服务，请联系管理员重置密码。';
      case 'rate_limited':
        return '请求过于频繁，请稍后再试。';
      default:
        break;
    }
    return error.message || '重置密码失败，请稍后重试。';
  }
  if (error instanceof Error && error.message) return error.message;
  return '重置密码失败，请检查网络后重试。';
}

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [codeSending, setCodeSending] = useState(false);
  const [codeCooldown, setCodeCooldown] = useState(0);
  const [codeSent, setCodeSent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const { data: instance, isError, error: instanceError, refetch } = useInstance();

  useEffect(() => {
    if (codeCooldown <= 0) return;
    const timer = window.setTimeout(() => setCodeCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [codeCooldown]);

  function handleEmailChange(value: string) {
    setEmail(value);
    setCode('');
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
        { email: normalized, purpose: 'reset' },
        { auth: false, silent: true },
      );
      setCodeSent('如果该邮箱已注册，验证码已发送，请查收。');
      setCodeCooldown(response.resendAfterSeconds || 60);
    } catch (submitError) {
      setError(resetErrorMessage(submitError));
    } finally {
      setCodeSending(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    const normalized = email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(normalized)) {
      setError('请输入正确的邮箱地址。');
      return;
    }
    if (!/^\d{6}$/.test(code.trim())) {
      setError('请输入 6 位邮箱验证码。');
      return;
    }
    if (password.length < 8) {
      setError('密码至少需要 8 位字符。');
      return;
    }
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致。');
      return;
    }
    setSubmitting(true);
    try {
      await api.post(
        '/auth/password/reset',
        { email: normalized, code: code.trim(), password },
        { auth: false, silent: true },
      );
      setSuccess(true);
    } catch (submitError) {
      setError(resetErrorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  }

  const footer = (
    <span>
      想起密码了？ <Link to="/login">返回登录</Link>
    </span>
  );

  if (success) {
    return (
      <AuthLayout title="密码已重置" subtitle="现在可以使用新密码登录你的账号。" footer={footer}>
        <div className="auth-result">
          <span className="auth-result-icon">
            <Icon name="circle-check" size={28} />
          </span>
          <h3>重置成功</h3>
          <p>旧登录会话已失效，请使用邮箱或用户名和新密码重新登录。</p>
          <Button variant="primary" size="lg" block onClick={() => navigate('/login')}>
            前往登录
          </Button>
        </div>
      </AuthLayout>
    );
  }

  if (isError) {
    return (
      <AuthLayout title="重置密码" subtitle="先读取服务器配置。" footer={footer}>
        <ErrorState error={instanceError} onRetry={() => void refetch()} />
      </AuthLayout>
    );
  }

  if (!instance) {
    return (
      <AuthLayout title="重置密码" subtitle="正在读取服务器配置…" footer={footer}>
        <LoadingState label="正在读取服务器配置…" />
      </AuthLayout>
    );
  }

  if (!instance.emailEnabled) {
    return (
      <AuthLayout title="重置密码" subtitle="通过邮箱验证重置密码。" footer={footer}>
        <div className="auth-result">
          <span className="auth-result-icon is-closed">
            <Icon name="lock" size={28} />
          </span>
          <h3>暂未配置邮箱服务</h3>
          <p>当前服务器无法发送找回密码邮件，请联系管理员重置密码。</p>
          <Button variant="primary" size="lg" block onClick={() => navigate('/login')}>
            返回登录
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="重置密码" subtitle="验证邮箱后设置新密码。" footer={footer}>
      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}

        <FormField label="邮箱" htmlFor="reset-email" required hint="请输入注册时使用的邮箱。">
          <input
            id="reset-email"
            className="input"
            type="email"
            value={email}
            onChange={(event) => handleEmailChange(event.target.value)}
            placeholder="name@example.com"
            autoComplete="email"
            autoFocus
            disabled={submitting}
          />
        </FormField>

        <FormField label="邮箱验证码" htmlFor="reset-code" required hint="验证码 10 分钟内有效。">
          <div className="input-code-row">
            <input
              id="reset-code"
              className="input"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="6 位验证码"
              autoComplete="one-time-code"
              disabled={submitting}
            />
            <Button
              id="send-reset-email-code"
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

        <FormField label="新密码" htmlFor="reset-password" required hint="至少 8 位字符。">
          <div className="input-affix-wrap">
            <input
              id="reset-password"
              className="input input-with-affix"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="设置新密码"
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

        <FormField label="确认新密码" htmlFor="reset-confirm-password" required>
          <input
            id="reset-confirm-password"
            className="input"
            type={showPassword ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            placeholder="再次输入新密码"
            autoComplete="new-password"
            disabled={submitting}
          />
        </FormField>

        <Button type="submit" variant="primary" size="lg" block loading={submitting}>
          {submitting ? '正在重置…' : '重置密码'}
        </Button>
      </form>
    </AuthLayout>
  );
}
