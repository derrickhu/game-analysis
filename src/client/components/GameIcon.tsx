import { useEffect, useState } from 'react';

import { publicPath } from '../publicBase';

const DEFAULT_GAME_ICON = publicPath('/game-icons/default.svg');

export function gameIconSrc(gameKey: string): string {
  return publicPath(`/game-icons/${gameKey}.png`);
}

export function GameIcon({
  gameKey,
  name,
  className = 'home-game-icon',
  size,
}: {
  gameKey: string;
  name: string;
  className?: string;
  size?: number;
}) {
  const [src, setSrc] = useState(gameIconSrc(gameKey));

  useEffect(() => {
    setSrc(gameIconSrc(gameKey));
  }, [gameKey]);

  return (
    <img
      className={className}
      src={src}
      alt=""
      title={name}
      style={size ? { width: size, height: size, borderRadius: Math.max(4, Math.round(size * 0.22)), objectFit: 'cover' } : undefined}
      onError={() => {
        if (src !== DEFAULT_GAME_ICON) setSrc(DEFAULT_GAME_ICON);
      }}
    />
  );
}
