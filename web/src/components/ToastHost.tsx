import { createPortal } from 'react-dom';
import { dismissToast, useToasts } from '../lib/toast';
import { cx } from '../lib/format';
import { Icon } from './Icon';

export function ToastHost() {
  const toasts = useToasts();
  if (toasts.length === 0) return null;
  return createPortal(
    <div className="toast-stack" aria-live="polite" aria-atomic="false">
      {toasts.map((item) => (
        <div key={item.id} className={cx('toast', `toast-${item.kind}`)} role={item.kind === 'error' ? 'alert' : 'status'}>
          <span className="toast-icon">
            <Icon
              name={item.kind === 'success' ? 'circle-check' : item.kind === 'error' ? 'alert' : 'info'}
              size={18}
            />
          </span>
          <span className="toast-message">{item.message}</span>
          <button
            type="button"
            className="toast-close"
            aria-label="关闭提示"
            onClick={() => dismissToast(item.id)}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
