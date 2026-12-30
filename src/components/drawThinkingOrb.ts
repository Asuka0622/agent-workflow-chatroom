// Latitude rings keep even spacing as the globe turns. The back hemisphere
// stays visible through the front, with depth encoded by size and opacity.
export function drawThinkingOrb(canvas: HTMLCanvasElement, size: number) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const density = Math.max(2, Math.min(3, window.devicePixelRatio || 1));
  canvas.width = canvas.height = Math.round(size * density);
  const scale = canvas.width / size;
  ctx.scale(scale, scale);
  const bands = size < 22 ? 5 : size < 48 ? 7 : 13;
  const points: [number, number, number][] = [];
  for (let i = 0; i < bands; i++) {
    const lat = Math.PI * ((i + .5) / bands - .5);
    const r = Math.cos(lat);
    const count = Math.max(3, Math.round(2 * bands * r));
    for (let j = 0; j < count; j++) {
      points.push([r, Math.sin(lat), 2 * Math.PI * (j + .5 * (i % 2)) / count]);
    }
  }

  function paint(c: CanvasRenderingContext2D, t: number) {
    const pitch = .23 * Math.sin(t * .67) - .15;
    const roll = .17 * Math.sin(t * .41 + .4);
    const radius = size * (.428 + .009 * Math.sin(t * 1.65));
    c.clearRect(0, 0, size, size);
    c.save();
    c.translate(size / 2, size / 2);
    c.rotate(roll);
    c.fillStyle = getComputedStyle(canvas).color;
    for (const [r, y, lon] of points) {
      const angle = lon + t * .82 + .18 * Math.sin(t * 1.2 + y * 3);
      const x = r * Math.cos(angle);
      const z = r * Math.sin(angle);
      const depth = y * Math.sin(pitch) + z * Math.cos(pitch);
      const height = y * Math.cos(pitch) - z * Math.sin(pitch);
      const perspective = radius / (1 - .18 * depth);
      const light = (depth + 1) / 2;
      const dot = (size / bands) * (.097 + .113 * light);
      c.globalAlpha = .085 + .91 * light * light;
      c.beginPath();
      c.arc(x * perspective, height * perspective, dot, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0, visible = true, last = -Infinity;
  const tick = (now: number) => {
    if (now - last >= 1000 / 45 || reduced.matches) {
      paint(ctx, now / 1000);
      last = now;
    }
    if (!reduced.matches && visible) frame = requestAnimationFrame(tick);
  };
  const refresh = () => {
    cancelAnimationFrame(frame);
    last = -Infinity;
    if (visible) tick(performance.now());
  };
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    refresh();
  });
  const theme = new MutationObserver(refresh);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-skin'] });
  observer.observe(canvas);
  reduced.addEventListener('change', refresh);
  refresh();
  return () => {
    visible = false;
    cancelAnimationFrame(frame);
    observer.disconnect();
    theme.disconnect();
    reduced.removeEventListener('change', refresh);
  };
}
