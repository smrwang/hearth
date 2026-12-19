import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Button } from './Button';
import { Modal } from './Modal';

interface AvatarCropperProps {
  file: File | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (file: File) => void | Promise<void>;
}

interface CropBox {
  x: number;
  y: number;
  size: number;
}

const STAGE_MAX = 320;
const MIN_CROP = 48;

/**
 * 头像框选裁剪：在图片上拖动方框选择区域，拖右下角圆点调整大小，
 * 确认后输出 512×512 JPEG 上传，避免整张手机原图作为头像下载。
 */
export function AvatarCropper({ file, busy = false, onCancel, onConfirm }: AvatarCropperProps) {
  const [image, setImage] = useState<{ url: string; width: number; height: number } | null>(null);
  const [crop, setCrop] = useState<CropBox>({ x: 0, y: 0, size: 0 });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ mode: 'move' | 'resize'; px: number; py: number; crop: CropBox } | null>(null);

  useEffect(() => {
    if (!file) {
      setImage(null);
      setCrop({ x: 0, y: 0, size: 0 });
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    let alive = true;
    img.onload = () => {
      if (!alive) return;
      const scale = STAGE_MAX / Math.max(img.naturalWidth, img.naturalHeight, 1);
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));
      const size = Math.max(MIN_CROP, Math.round(Math.min(width, height) * 0.8));
      setImage({ url, width, height });
      setCrop({ x: Math.round((width - size) / 2), y: Math.round((height - size) / 2), size });
    };
    img.onerror = () => {
      if (alive) setImage(null);
    };
    img.src = url;
    return () => {
      alive = false;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  useEffect(() => {
    if (!dragging) return;
    function handleMove(event: PointerEvent) {
      const drag = dragRef.current;
      if (!drag || !image) return;
      const dx = event.clientX - drag.px;
      const dy = event.clientY - drag.py;
      if (drag.mode === 'move') {
        setCrop({
          ...drag.crop,
          x: Math.min(Math.max(0, drag.crop.x + dx), Math.max(0, image.width - drag.crop.size)),
          y: Math.min(Math.max(0, drag.crop.y + dy), Math.max(0, image.height - drag.crop.size)),
        });
      } else {
        const maxSize = Math.min(image.width - drag.crop.x, image.height - drag.crop.y);
        const next = Math.min(Math.max(MIN_CROP, drag.crop.size + Math.max(dx, dy)), maxSize);
        setCrop({ ...drag.crop, size: Math.round(next) });
      }
    }
    function handleUp() {
      dragRef.current = null;
      setDragging(false);
    }
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [dragging, image]);

  function startDrag(mode: 'move' | 'resize', event: ReactPointerEvent) {
    if (!image || busy) return;
    event.preventDefault();
    if (mode === 'resize') event.stopPropagation();
    dragRef.current = { mode, px: event.clientX, py: event.clientY, crop };
    setDragging(true);
  }

  async function handleConfirm() {
    if (!file || !image || crop.size <= 0) return;
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('图片加载失败'));
        img.src = url;
      });
      const scale = img.naturalWidth / image.width;
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 512, 512);
      ctx.drawImage(
        img,
        crop.x * scale,
        crop.y * scale,
        crop.size * scale,
        crop.size * scale,
        0,
        0,
        512,
        512,
      );
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
      if (!blob) return;
      const cropped = new File(
        [blob],
        `${file.name.replace(/\.[^.]+$/, '') || 'avatar'}.jpg`,
        { type: 'image/jpeg' },
      );
      await onConfirm(cropped);
    } catch {
      /* 上层会提示错误；保留弹窗以便重试 */
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  return (
    <Modal
      open={Boolean(file)}
      title="裁剪头像"
      onClose={() => {
        if (!busy) onCancel();
      }}
      dismissible={!busy}
      size="sm"
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            取消
          </Button>
          <Button variant="primary" loading={busy} disabled={!image} onClick={() => void handleConfirm()}>
            使用这张头像
          </Button>
        </>
      }
    >
      <div className="avatar-crop-dialog">
        <p className="muted-text">拖动白色方框选择头像区域，拖右下角圆点可以调整范围。</p>
        {image ? (
          <div className="avatar-crop-stage" style={{ width: image.width, height: image.height }}>
            <img src={image.url} alt="待裁剪头像" className="avatar-crop-image" draggable={false} />
            <div
              className="avatar-crop-selection"
              style={{
                left: crop.x,
                top: crop.y,
                width: crop.size,
                height: crop.size,
              }}
              onPointerDown={(event) => startDrag('move', event)}
            >
              <span className="avatar-crop-grid" aria-hidden="true" />
              <span
                className="avatar-crop-handle"
                role="slider"
                aria-label="调整裁剪范围"
                onPointerDown={(event) => startDrag('resize', event)}
              />
            </div>
          </div>
        ) : (
          <div className="avatar-crop-empty">正在读取图片…</div>
        )}
        <p className="field-hint">输出为 512×512 的方形头像，文件更小、加载更快。</p>
      </div>
    </Modal>
  );
}
