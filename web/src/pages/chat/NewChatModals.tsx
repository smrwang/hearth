import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { Conversation, Group, User } from '../../types';
import { api, ApiError } from '../../lib/api';
import { Button } from '../../components/Button';
import { FormField } from '../../components/FormField';
import { Icon } from '../../components/Icon';
import { Modal } from '../../components/Modal';
import { UserSearch } from '../../components/UserSearch';

interface CommonModalProps {
  open: boolean;
  onClose: () => void;
}

export function DmModal({ open, onClose }: CommonModalProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) setError('');
  }, [open]);

  async function handlePick(user: User) {
    setError('');
    setBusyId(user.id);
    try {
      const conversation = await api.post<Conversation>('/conversations/dm', { userId: user.id });
      await queryClient.invalidateQueries({ queryKey: ['conversations'] });
      onClose();
      navigate(`/chat?c=${conversation.id}`);
    } catch (pickError) {
      setError(pickError instanceof ApiError ? pickError.message : '发起私聊失败，请稍后重试。');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="发起私聊"
      size="sm"
      footer={
        <Button variant="ghost" onClick={onClose}>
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
        actionLabel="私聊"
        busy={busyId !== null}
        emptyHint="输入用户名或显示名称，找到对方即可开始对话。"
        autoFocus
      />
    </Modal>
  );
}

export function GroupCreateModal({ open, onClose, onCreated }: CommonModalProps & { onCreated?: (group: Group) => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setError('');
    } else {
      setName('');
    }
  }, [open]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    const trimmed = name.trim();
    if (!trimmed) {
      setError('请输入群聊名称。');
      return;
    }
    if (trimmed.length > 64) {
      setError('群聊名称请控制在 64 个字符以内。');
      return;
    }
    setSubmitting(true);
    try {
      const group = await api.post<Group>('/groups', { name: trimmed });
      await queryClient.invalidateQueries({ queryKey: ['conversations'] });
      await queryClient.invalidateQueries({ queryKey: ['groups'] });
      onClose();
      navigate(`/chat?c=${group.conversationId}`);
      onCreated?.(group);
    } catch (createError) {
      setError(createError instanceof ApiError ? createError.message : '创建群聊失败，请稍后重试。');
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
      title="创建群聊"
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            取消
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="group-create-form"
            loading={submitting}
            icon={<Icon name="users" size={16} />}
          >
            创建群聊
          </Button>
        </>
      }
    >
      <form id="group-create-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}
        <FormField label="群聊名称" htmlFor="new-group-name" required>
          <input
            id="new-group-name"
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="例如：产品设计小组"
            maxLength={64}
            autoFocus
            disabled={submitting}
          />
        </FormField>
        <p className="form-note">
          创建后你就是群主，可以在群聊信息中添加成员、任命管理员或修改公告。
        </p>
      </form>
    </Modal>
  );
}
