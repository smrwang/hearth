import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { toast } from '../lib/toast';
import { useAuth } from '../context/AuthContext';
import { Button } from './Button';
import { FormField } from './FormField';
import { Icon } from './Icon';
import { Modal } from './Modal';

export function ForcePasswordChangeModal({ open }: { open: boolean }) {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setOldPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setError('');
  }, [open]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!oldPassword) {
      setError('请输入初始密码。');
      return;
    }
    if (newPassword.length < 8) {
      setError('新密码至少需要 8 位。');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致。');
      return;
    }
    if (newPassword === oldPassword) {
      setError('新密码不能与初始密码相同。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.post('/auth/change-password', { oldPassword, newPassword });
      toast('密码已修改，请使用新密码重新登录。', 'success');
      await signOut();
      navigate('/login', { replace: true });
    } catch (saveError) {
      setError(saveError instanceof ApiError ? saveError.message : '修改密码失败，请稍后重试。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => undefined}
      title="首次登录需要修改密码"
      size="sm"
      dismissible={false}
      hideClose
      footer={
        <Button variant="primary" type="submit" form="force-password-form" loading={saving}>
          修改密码并重新登录
        </Button>
      }
    >
      <form id="force-password-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        <p className="muted-text">
          此账号由管理员创建，请先修改初始密码。修改成功后当前会话会退出，需要重新登录。
        </p>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <FormField label="初始密码" htmlFor="force-password-old" required>
          <input
            id="force-password-old"
            className="input"
            type="password"
            value={oldPassword}
            onChange={(event) => setOldPassword(event.target.value)}
            autoComplete="current-password"
            disabled={saving}
            autoFocus
          />
        </FormField>
        <FormField label="新密码" htmlFor="force-password-new" required hint="至少 8 位">
          <input
            id="force-password-new"
            className="input"
            type="password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            autoComplete="new-password"
            disabled={saving}
          />
        </FormField>
        <FormField label="确认新密码" htmlFor="force-password-confirm" required>
          <input
            id="force-password-confirm"
            className="input"
            type="password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            autoComplete="new-password"
            disabled={saving}
          />
        </FormField>
      </form>
    </Modal>
  );
}
