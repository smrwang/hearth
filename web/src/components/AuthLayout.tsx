import type { ReactNode } from 'react';
import { PUBLIC_BASE, publicAsset } from '../lib/api';
import { useInstance } from '../lib/useInstance';
import { Icon } from './Icon';
import { ClientDownloadButton } from './ClientDownloadButton';
import { ConnectQr } from './ConnectQr';

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}

const HERO_POINTS = [
  { icon: 'chat', title: '消息', text: '群聊、私信与实时音视频通话，保持即时连接。' },
  { icon: 'feedback', title: '社区', text: '反馈、论坛、公告与版本发布，让声音被看见。' },
  { icon: 'projects', title: '协作', text: '项目、任务看板与群通知，让进展持续流动。' },
];

export function AuthLayout({ title, subtitle, children, footer }: AuthLayoutProps) {
  const { data: instance, isError, refetch } = useInstance();
  const bridge = window.hearthShell || window.HearthShell;
  const canSwitchServer = typeof bridge?.switchServer === 'function';

  return (
    <div className="auth-page">
      <div className="auth-page-download"><ClientDownloadButton /></div>
      <div className="auth-grid">
        <section className="auth-hero">
          <div className="auth-hero-orb auth-hero-orb-one" aria-hidden="true" />
          <div className="auth-hero-orb auth-hero-orb-two" aria-hidden="true" />
          <div className="auth-hero-brand">
            <img src={publicAsset('brand/hearth-icon.svg')} alt="" />
            <span>Hearth</span>
          </div>
          <div className="auth-hero-content">
            <p className="auth-hero-kicker">{instance?.name || 'Hearth'} · 社区协作空间</p>
            <h1>
              让沟通、社区与协作，
              <br />
              在同一个地方发生。
            </h1>
            <p className="auth-hero-lead">
              {instance?.description ||
                '为团队与社区打造的轻量协作平台。消息、反馈、论坛、项目与智能体，在一个清晰的空间里自然连接。'}
            </p>
            <div className="auth-hero-points">
              {HERO_POINTS.map((point) => (
                <div className="auth-hero-point" key={point.title}>
                  <span className="auth-hero-point-icon">
                    <Icon name={point.icon} size={19} />
                  </span>
                  <div>
                    <strong>{point.title}</strong>
                    <span>{point.text}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="auth-hero-foot">Chat · Community · Projects</div>
        </section>

        <section className="auth-panel">
          <div className="auth-card">
            <img className="auth-logo" src={publicAsset('brand/hearth-logo-primary.svg')} alt="Hearth" />
            <header className="auth-card-header">
              <h2>{title}</h2>
              <p>{subtitle}</p>
            </header>
            {isError && (
              <div className="form-error-banner auth-connect-error" role="alert">
                <Icon name="alert" size={17} />
                <span>暂时无法连接服务器，请检查网络或服务器地址。</span>
                <button type="button" className="auth-connect-retry" onClick={() => void refetch()}>
                  重试
                </button>
              </div>
            )}
            {children}
            {footer && <div className="auth-card-footer">{footer}</div>}
          </div>
          <div className="auth-connect-qr">
            <ConnectQr />
          </div>
          <p className="auth-panel-foot">
            {instance?.name || 'Hearth'} · {instance?.url || PUBLIC_BASE}
          </p>
          {canSwitchServer && (
            <button
              type="button"
              className="auth-switch-server"
              onClick={() => {
                try {
                  void bridge?.switchServer?.();
                } catch {
                  /* Native shell handles failures on its own screen. */
                }
              }}
            >
              <Icon name="globe" size={14} />
              更换服务器
            </button>
          )}
        </section>
      </div>
    </div>
  );
}
