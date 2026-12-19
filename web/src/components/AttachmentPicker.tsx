import { useEffect, useRef, useState } from 'react';
import type { Attachment } from '../types';
import { api } from '../lib/api';
import { cx, formatBytes } from '../lib/format';
import { toast } from '../lib/toast';
import { Button } from './Button';
import { Icon } from './Icon';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** 聊天/反馈里的大图在本地压到最长边 2048px，减少云端上传和下载耗时。 */
async function maybeCompressImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file;
  if (['image/gif', 'image/svg+xml'].includes(file.type)) return file;
  if (file.size < 1.2 * 1024 * 1024) return file;
  try {
    const url = URL.createObjectURL(file);
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('image decode failed'));
      img.src = url;
    }).finally(() => URL.revokeObjectURL(url));
    const maxSide = 2048;
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'image'}.jpg`, {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });
  } catch {
    return file;
  }
}

interface AttachmentPickerProps {
  attachments: Attachment[];
  onChange: (attachments: Attachment[]) => void;
  multiple?: boolean;
  accept?: string;
  label?: string;
  hint?: string;
  disabled?: boolean;
  compact?: boolean;
  onUploadingChange?: (uploading: boolean) => void;
}

export function AttachmentPicker({
  attachments,
  onChange,
  multiple = true,
  accept,
  label = '添加附件',
  hint = '单个文件不超过 50MB',
  disabled = false,
  compact = false,
  onUploadingChange,
}: AttachmentPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploadingCount, setUploadingCount] = useState(0);

  useEffect(() => {
    onUploadingChange?.(uploadingCount > 0);
  }, [onUploadingChange, uploadingCount]);

  async function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const accepted: File[] = [];
    for (const file of files) {
      if (file.size > MAX_UPLOAD_BYTES) {
        toast(`「${file.name}」超过 50MB 上限，未上传。`, 'error');
      } else {
        accepted.push(file);
      }
    }
    const queue = multiple ? accepted : accepted.slice(0, 1);
    if (queue.length === 0) {
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    let next = attachments;
    setUploadingCount((count) => count + queue.length);
    for (const rawFile of queue) {
      try {
        const file = await maybeCompressImage(rawFile);
        const uploaded = await api.upload<Attachment>(file);
        next = multiple ? [...next, uploaded] : [uploaded];
        onChange(next);
      } catch {
        /* API 层已经提示错误；继续上传剩余文件 */
      } finally {
        setUploadingCount((count) => Math.max(0, count - 1));
      }
    }
    if (inputRef.current) inputRef.current.value = '';
  }

  return (
    <div className={cx('attachment-picker', compact && 'attachment-picker-compact')}>
      <div className="attachment-picker-actions">
        <Button
          size="sm"
          variant="secondary"
          icon={<Icon name="paperclip" size={15} />}
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
        >
          {label}
        </Button>
        {hint && <span className="attachment-picker-hint">{hint}</span>}
        <input
          ref={inputRef}
          className="visually-hidden"
          type="file"
          multiple={multiple}
          accept={accept}
          onChange={(event) => void handleFiles(event.target.files)}
          tabIndex={-1}
        />
      </div>

      {uploadingCount > 0 && (
        <div className="attachment-uploading">
          <span className="spinner spinner-sm" aria-hidden="true" />
          正在上传 {uploadingCount} 个文件…
        </div>
      )}

      {attachments.length > 0 && (
        <div className="attachment-chips">
          {attachments.map((attachment) => {
            const isImage = attachment.mime?.startsWith('image/');
            return (
              <div className="attachment-chip" key={attachment.id}>
                {isImage ? (
                  <a href={attachment.url} target="_blank" rel="noreferrer" className="attachment-chip-thumb">
                    <img src={attachment.url} alt={attachment.name} loading="lazy" />
                  </a>
                ) : (
                  <span className="attachment-chip-icon">
                    <Icon name="file" size={17} />
                  </span>
                )}
                <span className="attachment-chip-copy">
                  <span className="attachment-chip-name" title={attachment.name}>
                    {attachment.name}
                  </span>
                  <span className="attachment-chip-meta">{formatBytes(attachment.size)}</span>
                </span>
                <button
                  type="button"
                  className="attachment-chip-remove"
                  aria-label={`移除 ${attachment.name}`}
                  disabled={disabled}
                  onClick={() => onChange(attachments.filter((item) => item.id !== attachment.id))}
                >
                  <Icon name="close" size={13} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
