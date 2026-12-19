import { useState } from 'react';
import type { Attachment } from '../types';
import { formatBytes } from '../lib/format';
import { Icon } from './Icon';
import { ImageLightbox } from './ImageLightbox';

export function AttachmentGallery({ attachments }: { attachments: Attachment[] }) {
  const [preview, setPreview] = useState<Attachment | null>(null);
  if (!attachments || attachments.length === 0) return null;
  const images = attachments.filter((item) => item.mime?.startsWith('image/'));
  const files = attachments.filter((item) => !item.mime?.startsWith('image/'));

  return (
    <div className="attachment-gallery">
      {images.length > 0 && (
        <div className="attachment-gallery-images">
          {images.map((image) => (
            <button
              type="button"
              className="attachment-gallery-image"
              key={image.id}
              onClick={() => setPreview(image)}
              aria-label={`预览图片 ${image.name}`}
            >
              <img src={image.url} alt={image.name} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className="attachment-gallery-files">
          {files.map((file) => (
            <a
              className="attachment-chip"
              key={file.id}
              href={file.url}
              download={file.name}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="attachment-chip-icon">
                <Icon name="file" size={17} />
              </span>
              <span className="attachment-chip-copy">
                <strong>{file.name}</strong>
                <small>{formatBytes(file.size)}</small>
              </span>
              <Icon name="download" size={15} />
            </a>
          ))}
        </div>
      )}
      <ImageLightbox image={preview} onClose={() => setPreview(null)} />
    </div>
  );
}
