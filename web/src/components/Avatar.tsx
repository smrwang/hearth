import { useEffect, useState, type CSSProperties } from 'react';
import { avatarHue, cx, initials } from '../lib/format';

interface AvatarProps {
  name?: string | null;
  src?: string | null;
  size?: number;
  className?: string;
  square?: boolean;
  title?: string;
}

export function Avatar({ name, src, size = 40, className, square = false, title }: AvatarProps) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);

  const style = {
    width: size,
    height: size,
    fontSize: Math.max(11, Math.round(size * 0.36)),
    borderRadius: square ? Math.round(size * 0.26) : '50%',
    '--avatar-hue': avatarHue(name),
  } as CSSProperties;

  if (src && !broken) {
    return (
      <span className={cx('avatar', square && 'avatar-square', className)} style={style} title={title || name || ''}>
        <img src={src} alt={name || ''} loading="lazy" onError={() => setBroken(true)} />
      </span>
    );
  }

  return (
    <span
      className={cx('avatar avatar-fallback', square && 'avatar-square', className)}
      style={style}
      title={title || name || ''}
      aria-label={name || '用户头像'}
    >
      {initials(name)}
    </span>
  );
}
