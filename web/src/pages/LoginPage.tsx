import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { useInstance } from '../lib/useInstance';
import { useAuth } from '../context/AuthContext';
import { AuthLayout } from '../components/AuthLayout';
import { Button } from '../components/Button';
import { FormField } from '../components/FormField';
import { Icon } from '../components/Icon';

function loginErrorMessage(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 401) return '账号或密码不正确，请重新输入。';
    if (error.status === 403) return error.message || '该账号当前无法登录，请联系管理员。';
    return error.message || '登录失败，请稍后重试。';
  }
  if (error instanceof Error && error.message) return error.message;
  return '登录失败，请检查网络后重试。';
}

export function LoginPage() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const { data: instance } = useInstance();

  const fromState = (location.state as { from?: string } | null)?.from || '';
  let inviteFromState = '';
  try {
    inviteFromState = new URL(fromState, window.location.origin).searchParams.get('invite') || '';
  } catch {
    inviteFromState = '';
  }
  const invite = searchParams.get('invite') || inviteFromState;
  const from = (location.state as { from?: string } | null)?.from;
  const target = from && !from.startsWith('/login') && !from.startsWith('/register') ? from : '/chat';

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!login.trim()) {
      setError('请输入用户名或邮箱。');
      return;
    }
    if (!password) {
      setError('请输入密码。');
      return;
    }
    setSubmitting(true);
    try {
      await signIn(login.trim(), password);
      navigate(target, { replace: true });
    } catch (submitError) {
      setError(loginErrorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="欢迎回来"
      subtitle="登录你的 Hearth 账号，继续沟通与协作。"
      footer={
        instance?.registration !== 'closed' ? (
          <span>
            还没有账号？ <Link to={invite ? `/register?invite=${encodeURIComponent(invite)}` : '/register'}>创建账号</Link>
          </span>
        ) : (
          <span>当前服务器已关闭注册，如需访问请联系管理员。</span>
        )
      }
    >
      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}

        <FormField label="用户名或邮箱" htmlFor="login-account" required>
          <input
            id="login-account"
            className="input"
            value={login}
            onChange={(event) => setLogin(event.target.value)}
            placeholder="请输入用户名或邮箱"
            autoComplete="username"
            autoCapitalize="none"
            autoFocus
            disabled={submitting}
          />
        </FormField>

        <FormField label="密码" htmlFor="login-password" required>
          <div className="input-affix-wrap">
            <input
              id="login-password"
              className="input input-with-affix"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="请输入密码"
              autoComplete="current-password"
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

        {instance?.emailEnabled && (
          <div className="auth-inline-links">
            <Link to="/forgot-password" className="auth-forgot-link">忘记密码？</Link>
          </div>
        )}

        <Button type="submit" variant="primary" size="lg" block loading={submitting}>
          {submitting ? '正在登录…' : '登录'}
        </Button>

        <p className="auth-form-note">
          {instance?.registration === 'invite'
            ? '当前服务器仅支持邀请注册，请使用管理员提供的邀请链接。'
            : instance?.registration === 'approval'
              ? '新账号需要管理员审核通过后才能登录。'
              : '登录即表示你同意在社区中保持友善与尊重。'}
        </p>
      </form>
    </AuthLayout>
  );
}
