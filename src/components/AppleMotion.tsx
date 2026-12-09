import React, { useEffect } from 'react';

const TICKS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

/**
 * Authentic macOS / iOS 12-petal radial Activity Indicator.
 * Crisp rounded ticks that fade sequentially like NSProgressIndicator / UIActivityIndicatorView.
 */
export const AppleSpinner: React.FC<{ size?: number; className?: string }> = ({
  size = 14,
  className = '',
}) => (
  <span
    className={`ap-spinner ${className}`.trim()}
    style={{ width: size, height: size }}
    aria-hidden="true"
  >
    {TICKS.map((i) => (
      <span
        key={i}
        className="ap-spinner-tick"
        style={{
          transform: `rotate(${i * 30}deg) translateY(-135%)`,
          animationDelay: `${((i - 12) * (0.84 / 12)).toFixed(3)}s`,
        }}
      />
    ))}
  </span>
);

/**
 * iMessage / Apple Intelligence 3-dot breathing wave indicator.
 */
export const AppleTypingDots: React.FC<{ className?: string }> = ({ className = '' }) => (
  <span className={`ap-typing-dots ${className}`.trim()} aria-hidden="true">
    <span />
    <span />
    <span />
  </span>
);

/**
 * macOS rounded shimmer skeleton rows for async list loading states.
 */
export const AppleSkeletonList: React.FC<{ rows?: number }> = ({ rows = 3 }) => (
  <div className="ap-skeleton-list" aria-busy="true">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="ap-skel-row">
        <span className="ap-skel-pill" />
        <span
          className="ap-skel-line"
          style={{ width: `${62 + ((i * 17) % 26)}%` }}
        />
        <span className="ap-skel-meta" />
      </div>
    ))}
  </div>
);

const TAP_SELECTOR = [
  '.studio-new-chat-btn',
  '.ap-quick-card',
  '.studio-thread-item',
  '.studio-wb-item',
  '.wb-dock-btn',
  '.studio-icon-btn',
  '.studio-canvas-toggle',
  '.studio-repo-chip',
  '.workflow-pill-btn',
  '.at-pill',
  '.composer-plus-btn',
  '.send-circle',
  '.turn-action-btn',
  '.stage-chip',
  '.ap-pipeline-row',
  '.ap-assistant-pill',
  '.cc-dock-btn',
  '.cc-run-btn',
  '.cc-zoom-btn',
  '.cc-zoom-pct',
  '.cc-palette-item',
  '.cc-more-item',
  '.cc-simple-chip',
  '.cc-simple-add-btn',
  '.cc-step-edit-btn',
  '.cc-simple-ai-btn',
  '.btn',
].join(',');

/**
 * Global pointer-origin Apple Liquid Glass luminous tap pulse.
 * Spawns a subtle GPU-composited radial light bloom from the exact click coordinates
 * without changing element layout or interfering with canvas drags.
 */
export function useAppleTapPulse(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    if (typeof window === 'undefined') return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const raw = e.target as HTMLElement | null;
      if (!raw || typeof raw.closest !== 'function') return;
      const host = raw.closest<HTMLElement>(TAP_SELECTOR);
      if (!host) return;
      if ((host as HTMLButtonElement).disabled || host.getAttribute('aria-disabled') === 'true') {
        return;
      }

      const rect = host.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const size = Math.max(rect.width, rect.height) * 1.45;
      const x = e.clientX - rect.left - size / 2;
      const y = e.clientY - rect.top - size / 2;

      const wave = document.createElement('span');
      const isFilledAccent =
        host.classList.contains('studio-new-chat-btn') ||
        host.classList.contains('btn-primary') ||
        host.classList.contains('btn-ink') ||
        host.classList.contains('btn-success') ||
        host.classList.contains('send-circle');

      wave.className = `ap-tap-wave ${isFilledAccent ? 'is-bright' : ''}`;
      wave.style.width = `${size}px`;
      wave.style.height = `${size}px`;
      wave.style.left = `${x}px`;
      wave.style.top = `${y}px`;

      host.classList.add('ap-tap-host');
      host.appendChild(wave);

      const cleanup = () => {
        wave.remove();
      };
      wave.addEventListener('animationend', cleanup, { once: true });
      window.setTimeout(cleanup, 560);
    };

    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [enabled]);
}
