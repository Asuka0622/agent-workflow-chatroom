import { flushSync } from 'react-dom';
import type { MouseEvent } from 'react';

let current: ViewTransition | undefined;

export function changeAppearance(event: MouseEvent<HTMLButtonElement>, kind: 'theme' | 'skin', update: () => void) {
  const root = document.documentElement;
  current?.skipTransition();
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update();
    return;
  }

  const box = event.currentTarget.getBoundingClientRect();
  const x = event.detail ? event.clientX : box.left + box.width / 2;
  const y = event.detail ? event.clientY : box.top + box.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.style.setProperty('--reveal-x', x + 'px');
  root.style.setProperty('--reveal-y', y + 'px');
  root.style.setProperty('--reveal-end', Math.ceil(radius * 1.18) + 'px');
  root.style.setProperty('--reveal-softness', Math.ceil(radius * 0.18) + 'px');
  root.dataset.appearanceChange = kind === 'theme' && 'registerProperty' in CSS ? 'reveal' : 'fade';

  const transition = document.startViewTransition(() => flushSync(update));
  current = transition;
  const cleanup = () => {
    if (current !== transition) return;
    current = undefined;
    delete root.dataset.appearanceChange;
    for (const key of ['x', 'y', 'end', 'softness']) root.style.removeProperty('--reveal-' + key);
  };
  void transition.finished.then(cleanup, cleanup);
}
