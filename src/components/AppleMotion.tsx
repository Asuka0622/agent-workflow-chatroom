import React, { useEffect, useMemo } from 'react';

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

const GLASS_LIGHT_SELECTOR = [
  '.studio-topbar-left',
  '.studio-topbar-right',
  '.studio-progress-inner',
  '.studio-composer-card',
  '.studio-sidebar',
  '.ap-quick-card',
  '.cc-freeform-dock',
  '.cc-step-card',
  '.chat-brief-card',
].join(',');

/**
 * Interactive Apple Liquid Glass specular light tracker.
 * Updates --lg-x / --lg-y / --lg-o CSS variables directly on hovered glass surfaces
 * (rAF-throttled, zero React re-renders) so curved glass reflects light as the cursor glides.
 */
export function useLiquidGlassLight(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    if (typeof window === 'undefined') return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    let activeHost: HTMLElement | null = null;
    let rafId = 0;
    let lastX = 0;
    let lastY = 0;

    const clearHost = (el: HTMLElement | null) => {
      if (!el) return;
      el.style.setProperty('--lg-o', '0');
    };

    const flush = () => {
      rafId = 0;
      if (!activeHost) return;
      const rect = activeHost.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const x = Math.round(lastX - rect.left);
      const y = Math.round(lastY - rect.top);
      activeHost.style.setProperty('--lg-x', `${x}px`);
      activeHost.style.setProperty('--lg-y', `${y}px`);
      activeHost.style.setProperty('--lg-o', '1');
    };

    const onPointerMove = (e: PointerEvent) => {
      const raw = e.target as HTMLElement | null;
      const host = raw && typeof raw.closest === 'function' ? raw.closest<HTMLElement>(GLASS_LIGHT_SELECTOR) : null;
      if (host !== activeHost) {
        clearHost(activeHost);
        activeHost = host;
      }
      if (!host) return;
      lastX = e.clientX;
      lastY = e.clientY;
      if (!rafId) {
        rafId = window.requestAnimationFrame(flush);
      }
    };

    const onPointerLeave = () => {
      clearHost(activeHost);
      activeHost = null;
    };

    document.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('blur', onPointerLeave);
    document.addEventListener('pointerleave', onPointerLeave);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      clearHost(activeHost);
      document.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('blur', onPointerLeave);
      document.removeEventListener('pointerleave', onPointerLeave);
    };
  }, [enabled]);
}

interface LensOpticSpec {
  id: string;
  width: number;
  height: number;
  radius: number;
  bevel: number;
  displacement: number;
  dome: number;
}

const LIQUID_LENS_SPECS: readonly LensOpticSpec[] = [
  // Crisp Water-Droplet Pill Refraction (Topbar Capsules, Floating Progress Pill, Canvas Dock)
  { id: 'ap-liquid-lens', width: 220, height: 64, radius: 32, bevel: 24, displacement: 0.26, dome: 0.14 },
  // Sculpted Thick Crystal Capsule Refraction (Floating Composer & Inset Sidebar)
  { id: 'ap-liquid-lens-soft', width: 240, height: 140, radius: 28, bevel: 26, displacement: 0.14, dome: 0.08 },
];

/**
 * Generates a physically accurate rounded-rect SDF convex-lens displacement normal map
 * (optically clear low-distortion center for crisp UI legibility + pronounced convex
 * meniscus refraction around the rounded glass perimeter & corners, matching Apple iOS 26 / macOS Tahoe).
 */
function buildConvexLensMapDataUrl({ width, height, radius, bevel, dome }: LensOpticSpec): string {
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(width, height);
  const data = img.data;
  const flatHalfW = width / 2 - radius;
  const flatHalfH = height / 2 - radius;

  for (let y = 0; y < height; y++) {
    const py = y + 0.5 - height / 2;
    const ny = py / (height / 2);
    for (let x = 0; x < width; x++) {
      const px = x + 0.5 - width / 2;
      const nx = px / (width / 2);

      const edgeX = Math.max(0, Math.abs(px) - flatHalfW);
      const edgeY = Math.max(0, Math.abs(py) - flatHalfH);
      const dist = Math.hypot(edgeX, edgeY);
      const depth = (radius - dist) / bevel;

      // Subtle central liquid dome curvature so scrolled cards gently swell beneath the crystal
      let dx = -nx * dome * 120;
      let dy = -ny * dome * 120;

      // Pronounced inward meniscus refraction at the rounded bevel perimeter
      if (dist > 0 && depth < 1) {
        const clampedDepth = Math.max(0, depth);
        const bevelCurve = Math.cos((Math.PI * clampedDepth) / 2) ** 2;
        const bend = (-116 * bevelCurve) / dist;
        dx += bend * edgeX * Math.sign(px);
        dy += bend * edgeY * Math.sign(py);
      }

      const idx = (y * width + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(128 + dx)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + dy)));
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Hidden SVG optical filter definitions enabling real Chromium hardware-accelerated
 * Liquid Glass convex-lens backdrop refraction (`backdrop-filter: url(#ap-liquid-lens)`).
 * Uses `primitiveUnits="objectBoundingBox"` so each lens normal map scales seamlessly
 * to any pill, capsule, or panel aspect ratio without edge clipping.
 */
export const LiquidGlassFilters: React.FC<{ enabled?: boolean }> = ({ enabled = true }) => {
  const maps = useMemo(() => {
    if (!enabled) return null;
    if (typeof CSS !== 'undefined' && !CSS.supports('backdrop-filter', 'url(#ap-liquid-lens)')) {
      return null;
    }
    return LIQUID_LENS_SPECS.map((spec) => buildConvexLensMapDataUrl(spec));
  }, [enabled]);

  if (!enabled || !maps || !maps.every(Boolean)) return null;

  return (
    <svg
      width="0"
      height="0"
      aria-hidden="true"
      focusable="false"
      style={{ position: 'fixed', width: 0, height: 0, pointerEvents: 'none', overflow: 'hidden' }}
    >
      <defs>
        {LIQUID_LENS_SPECS.map((spec, idx) => (
          <filter
            key={spec.id}
            id={spec.id}
            x="-12%"
            y="-20%"
            width="124%"
            height="140%"
            primitiveUnits="objectBoundingBox"
            colorInterpolationFilters="sRGB"
          >
            <feImage
              href={maps[idx]}
              x="0"
              y="0"
              width="1"
              height="1"
              preserveAspectRatio="none"
              result="lensMap"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="lensMap"
              scale={spec.displacement}
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        ))}
      </defs>
    </svg>
  );
};
