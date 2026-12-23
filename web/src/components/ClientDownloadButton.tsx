import { useState } from 'react';
import { CLIENT_DOWNLOADS, CLIENT_RELEASE_URL } from '../lib/downloads';
import { cx } from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { ConnectQr } from './ConnectQr';

interface ClientDownloadButtonProps {
  className?: string;
  compact?: boolean;
}

/**
 * Public download trigger. It never reads authentication state, so it renders
 * identically on login/registration pages and inside the authenticated shell.
 */
export function ClientDownloadButton({ className, compact = false }: ClientDownloadButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className={cx('client-download-trigger', compact && 'is-compact', className)}
        onClick={() => setOpen(true)}
      >
        <Icon name="download" size={15} />
        <span>{compact ? '下载客户端' : '下载客户端'}</span>
      </button>
      <Modal
        open={open}
        title="下载 Hearth 客户端"
        size="lg"
        onClose={() => setOpen(false)}
        footer={
          <div className="download-modal-footer">
            <span>所有客户端均连接你自己的 Hearth 服务器。</span>
            <a href={CLIENT_RELEASE_URL} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
              版本与校验
            </a>
          </div>
        }
      >
        <div className="client-download-list">
          <p className="client-download-intro">
            无需登录即可下载。选择平台后安装，首次打开输入服务器地址，或用 Hearth App 扫描下面的连接二维码。
          </p>
          <ConnectQr className="download-connect-qr" />
          <div className="client-download-grid">
            {CLIENT_DOWNLOADS.map((client) => (
              <article className="client-download-card" key={client.id}>
                <div className="client-download-head">
                  <strong>{client.platform}</strong>
                  <span>{client.version}</span>
                </div>
                <p>{client.note}</p>
                <div className="client-download-actions">
                  <a
                    className="btn btn-primary btn-sm"
                    href={client.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    download={client.download ? '' : undefined}
                  >
                    <Icon name="download" size={14} />
                    <span>{client.action}</span>
                  </a>
                  {client.secondaryHref && (
                    <a
                      className="btn btn-secondary btn-sm"
                      href={client.secondaryHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      download={client.download ? '' : undefined}
                    >
                      {client.secondaryAction}
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>
        </div>
      </Modal>
    </>
  );
}
