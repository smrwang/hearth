import { appUrl } from '../lib/api';
import { cx } from '../lib/format';

export function ConnectQr({ className }: { className?: string }) {
  return (
    <div className={cx('connect-qr', className)}>
      <img className="connect-qr-image" src={appUrl('api/v1/embed/qr.png')} alt="Hearth App 扫码连接二维码" />
      <div className="connect-qr-copy">
        <strong>手机 App 扫码连接</strong>
        <p>用 Hearth App 扫描二维码，直接连接到当前服务器。</p>
      </div>
    </div>
  );
}
