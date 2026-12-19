import type { Attachment } from '../types';
import { formatBytes } from '../lib/format';
import { Modal } from './Modal';
import { Icon } from './Icon';

interface ImageLightboxProps {
  image: Attachment | null;
  onClose: () => void;
}

export function ImageLightbox({ image, onClose }: ImageLightboxProps) {
  return (
    <Modal
      open={Boolean(image)}
      title={image?.name || '图片预览'}
      onClose={onClose}
      size="lg"
      bodyClassName="lightbox-body"
      footer={
        image ? (
          <a
            className="btn btn-primary btn-md"
            href={image.url}
            download={image.name}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name="download" size={16} />
            <span className="btn-label">下载（{formatBytes(image.size)}）</span>
          </a>
        ) : null
      }
    >
      {image && (
        <div className="lightbox-image-wrap">
          <img className="lightbox-image" src={image.url} alt={image.name} />
        </div>
      )}
    </Modal>
  );
}
