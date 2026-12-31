import React from 'react';
import { drawThinkingOrb } from './drawThinkingOrb';
import './run-motion.css';

export function ThinkingOrb({ size = 28 }: { size?: number }) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    if (ref.current) return drawThinkingOrb(ref.current, size);
  }, [size]);
  return <canvas ref={ref} className="thinking-orb" aria-hidden="true" style={{ width: size, height: size }} />;
}
