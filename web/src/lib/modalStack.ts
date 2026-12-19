import { useEffect, useRef } from 'react';

const stack: symbol[] = [];

/** 弹窗层栈：只有最上层响应 Escape；关闭后下一层恢复。 */
export function useModalLayer(active: boolean, onEscape: () => void) {
  const idRef = useRef<symbol | null>(null);
  if (!idRef.current) idRef.current = Symbol('modal-layer');
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return;
    const id = idRef.current as symbol;
    stack.push(id);
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (stack[stack.length - 1] !== id) return;
      event.stopPropagation();
      escapeRef.current();
    };
    document.addEventListener('keydown', handler);
    return () => {
      const index = stack.lastIndexOf(id);
      if (index >= 0) stack.splice(index, 1);
      document.removeEventListener('keydown', handler);
    };
  }, [active]);
}
