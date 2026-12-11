import { useRef, useState, type CSSProperties, type PointerEvent } from 'react';

const OPTICS = [
  { id: 'rinne-glass-capsule', width: 180, height: 48, radius: 12, bevel: 10, displacement: 0.08 },
  { id: 'rinne-glass-lens', width: 96, height: 64, radius: 32, bevel: 19, displacement: 0.22 },
] as const;

function bakeDisplacement({ width, height, radius, bevel }: typeof OPTICS[number]): string | undefined {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return undefined;

  const map = context.createImageData(width, height);
  const flatHalfWidth = width / 2 - radius;
  const flatHalfHeight = height / 2 - radius;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5 - width / 2;
      const py = y + 0.5 - height / 2;
      const edgeX = Math.max(0, Math.abs(px) - flatHalfWidth);
      const edgeY = Math.max(0, Math.abs(py) - flatHalfHeight);
      const distance = Math.hypot(edgeX, edgeY);
      const depth = (radius - distance) / bevel;
      const offset = (y * width + x) * 4;

      map.data[offset] = 128;
      map.data[offset + 1] = 128;
      map.data[offset + 2] = 128;
      map.data[offset + 3] = 255;

      // Bend the backdrop at the rounded bevel and keep the center optically flat.
      if (distance > 0 && depth < 1) {
        const bevelCurve = Math.cos(Math.PI * Math.max(0, depth) / 2) ** 2;
        const bend = -110 * bevelCurve / distance;
        map.data[offset] += bend * edgeX * Math.sign(px);
        map.data[offset + 1] += bend * edgeY * Math.sign(py);
      }
    }
  }
  context.putImageData(map, 0, 0);
  return canvas.toDataURL('image/png');
}

let cachedMaps: Array<string | undefined> | undefined;

export function LiquidGlassDefinitions() {
  const [maps] = useState(() => {
    if (typeof CSS === 'undefined' || !CSS.supports('backdrop-filter', 'url(#rinne-glass-lens)')) return undefined;
    cachedMaps ??= OPTICS.map(bakeDisplacement);
    return cachedMaps;
  });
  if (!maps?.every(Boolean)) return null;

  return (
    <svg className="rinne-glass-definitions" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        {OPTICS.map(({ id, displacement }, index) => (
          <filter
            key={id}
            id={id}
            x="-12%"
            y="-20%"
            width="124%"
            height="140%"
            primitiveUnits="objectBoundingBox"
            colorInterpolationFilters="sRGB"
          >
            <feImage
              href={maps[index]}
              x="0"
              y="0"
              width="1"
              height="1"
              preserveAspectRatio="none"
              result="bevel"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="bevel"
              scale={displacement}
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        ))}
      </defs>
    </svg>
  );
}

interface GlassRangeProps {
  label: string;
  options: readonly [string, string, ...string[]];
  value: number;
  onChange: (value: number) => void;
}

export function GlassRange({ label, options, value, onChange }: GlassRangeProps) {
  const lastIndex = options.length - 1;
  const fraction = value / lastIndex;
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; left: number; width: number; offset: number } | null>(null);
  const [dragFraction, setDragFraction] = useState<number | null>(null);

  const moveLens = (event: PointerEvent<HTMLInputElement>) => {
    const active = drag.current;
    if (active?.pointerId !== event.pointerId) return;
    const position = (event.clientX - active.left - active.offset) / active.width;
    setDragFraction(Math.max(0, Math.min(1, position)));
  };

  const startDrag = (event: PointerEvent<HTMLInputElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const track = trackRef.current?.getBoundingClientRect();
    if (!track?.width) return;
    const offset = event.clientX - (track.left + track.width * fraction);
    const halfThumb = track.left - event.currentTarget.getBoundingClientRect().left;
    drag.current = {
      pointerId: event.pointerId,
      left: track.left,
      width: track.width,
      offset: Math.abs(offset) <= halfThumb ? offset : 0,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    moveLens(event);
  };

  const stopDrag = (event: PointerEvent<HTMLInputElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragFraction(null);
  };

  return (
    <div className="rinne-glass-range">
      <div
        className="rinne-glass-range-control"
        data-dragging={dragFraction !== null}
        style={{ '--rinne-range-ratio': dragFraction ?? fraction } as CSSProperties}
      >
        <div className="rinne-glass-range-track" ref={trackRef} aria-hidden="true">
          <span className="rinne-glass-range-rail">
            <span className="rinne-glass-range-fill" />
          </span>
          <span className="rinne-glass-range-travel">
            <span className="rinne-glass-range-lens" />
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={lastIndex}
          step={1}
          value={value}
          aria-label={label}
          aria-valuetext={options[value]}
          onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
          onPointerDown={startDrag}
          onPointerMove={moveLens}
          onPointerUp={stopDrag}
          onPointerCancel={stopDrag}
          onLostPointerCapture={stopDrag}
        />
      </div>
      <span className="rinne-glass-range-value" aria-hidden="true">{options[value]}</span>
    </div>
  );
}
