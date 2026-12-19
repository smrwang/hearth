import type { ReactNode } from 'react';
import { ApiError } from '../lib/api';
import { cx } from '../lib/format';
import { Button } from './Button';
import { Icon } from './Icon';

interface EmptyStateProps {
  icon?: string;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}

export function EmptyState({ icon = 'chat', title, description, action, className, compact }: EmptyStateProps) {
  return (
    <div className={cx('empty-state', compact && 'empty-state-compact', className)}>
      <span className="empty-icon">
        <Icon name={icon} size={compact ? 22 : 28} />
      </span>
      <h3>{title}</h3>
      {description && <div className="empty-desc">{description}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function LoadingState({ label = '正在加载…', compact = false, className }: { label?: string; compact?: boolean; className?: string }) {
  return (
    <div className={cx('loading-state', compact && 'loading-state-compact', className)} role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

interface ErrorStateProps {
  error?: unknown;
  message?: string;
  onRetry?: () => void;
  compact?: boolean;
}

export function ErrorState({ error, message, onRetry, compact }: ErrorStateProps) {
  const text =
    message ||
    (error instanceof ApiError
      ? error.message
      : error instanceof Error
        ? error.message
        : '内容加载失败，请稍后重试。');
  return (
    <div className={cx('error-state', compact && 'error-state-compact')} role="alert">
      <span className="error-icon">
        <Icon name="alert" size={compact ? 18 : 24} />
      </span>
      <div className="error-copy">
        <strong>加载失败</strong>
        <span>{text}</span>
      </div>
      {onRetry && (
        <Button size="sm" variant="secondary" icon={<Icon name="refresh" size={15} />} onClick={onRetry}>
          重试
        </Button>
      )}
    </div>
  );
}
