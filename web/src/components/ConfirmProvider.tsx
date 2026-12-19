import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Button } from './Button';
import { Modal } from './Modal';

export interface ConfirmOptions {
  title: string;
  message: ReactNode;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

interface ConfirmState {
  options: ConfirmOptions;
  resolve: (value: boolean) => void;
}

interface ConfirmContextValue {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const ConfirmContext = createContext<ConfirmContextValue | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ConfirmState | null>(null);

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setState((previous) => {
        previous?.resolve(false);
        return { options, resolve };
      });
    });
  }, []);

  const close = (result: boolean) => {
    const current = state;
    setState(null);
    current?.resolve(result);
  };

  const value = useMemo(() => ({ confirm }), [confirm]);

  return (
    <ConfirmContext.Provider value={value}>
      {children}
      <Modal
        open={Boolean(state)}
        title={state?.options.title || '请确认'}
        onClose={() => close(false)}
        size="sm"
        footer={
          <>
            <Button onClick={() => close(false)}>{state?.options.cancelText || '取消'}</Button>
            <Button
              variant={state?.options.danger ? 'danger' : 'primary'}
              onClick={() => close(true)}
            >
              {state?.options.confirmText || '确认'}
            </Button>
          </>
        }
      >
        <div className="confirm-text">{state?.options.message}</div>
      </Modal>
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const context = useContext(ConfirmContext);
  if (!context) throw new Error('useConfirm 必须在 ConfirmProvider 内使用');
  return context.confirm;
}
