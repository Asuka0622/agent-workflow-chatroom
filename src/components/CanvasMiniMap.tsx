import React from 'react';
import { MiniMap, useReactFlow, useStore, type Node } from '@xyflow/react';

type Props = {
  dark: boolean;
  label: string;
  focusNode: (id: string) => void;
  manual: () => void;
};

export function CanvasMiniMap({ dark, label, focusNode, manual }: Props) {
  const { getZoom, setCenter } = useReactFlow();
  const width = useStore(s => s.width);
  const height = useStore(s => s.height);
  const compact = width < 900 || height < 600;
  // Use actual SVG dimensions so pointer coordinates and drag distance stay in sync.
  const size = compact ? { width: 126, height: 90 } : { width: 174, height: 124 };
  const bottom = width < 565 ? 110 : width < 900 ? 64 : 14;
  const color = React.useCallback((node: Node) => {
    const state = node.data.state as { status?: string } | undefined;
    switch (state?.status) {
      case 'completed': return dark ? '#71dcb5' : '#087453';
      case 'waiting_approval': return dark ? '#ffc16b' : '#a35c00';
      case 'running': return dark ? '#89baff' : '#215dc8';
      case 'failed': return dark ? '#ff9299' : '#bc2c40';
      default: return dark ? '#939faf' : '#8793a3';
    }
  }, [dark]);

  return <MiniMap className="cc-minimap" ariaLabel={label}
    style={{ ...size, margin: 0, right: 14, bottom, boxSizing: 'content-box' }}
    pannable zoomable offsetScale={8}
    maskColor={dark ? 'rgba(12,16,23,.45)' : 'rgba(241,245,249,.52)'}
    maskStrokeColor={dark ? '#9abfff' : '#3164b8'} maskStrokeWidth={1.6}
    nodeColor={color} nodeBorderRadius={14}
    onNodeClick={(event, node) => {
      event.stopPropagation();
      focusNode(node.id);
    }}
    onClick={(event, point) => {
      event.stopPropagation();
      manual();
      const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180;
      void setCenter(point.x, point.y, { zoom: getZoom(), duration });
    }}
  />;
}
