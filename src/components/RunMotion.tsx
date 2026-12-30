import { drawThinkingOrb } from './drawThinkingOrb';
import React from 'react';
import { BaseEdge, getSmoothStepPath, MarkerType, useStore, type EdgeProps, type Edge } from '@xyflow/react';
import type { WorkflowEdgeConfig, NodeKind } from '../../shared/types';
import type { RouteState } from '../workflowRoutes';
import './run-motion.css';

export const MODEL_NODE_KINDS = new Set<NodeKind>(['llm', 'consensus', 'debate', 'review_loop']);

export function ThinkingOrb({ size = 28 }: { size?: number }) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    if (ref.current) return drawThinkingOrb(ref.current, size);
  }, [size]);
  return <canvas ref={ref} className="thinking-orb" aria-hidden="true" style={{ width: size, height: size }} />;
}


const routeColors = {
  dark: { idle: '#687385', inactive: '#454d59', passed: '#56b89b', approval: '#ffc16b', live: '#83baff', next: '#a5b9d2', failed: '#ff9299' },
  light: { idle: '#98a3b3', inactive: '#c2c9d3', passed: '#178469', approval: '#a35c00', live: '#215dc8', next: '#506f99', failed: '#bc2c40' },
};

export function routeAppearance(edge: WorkflowEdgeConfig, state: RouteState, dark: boolean): Partial<Edge> {
  const stroke = routeColors[dark ? 'dark' : 'light'][state];
  const muted = state === 'idle' || state === 'inactive';
  return {
    type: 'route',
    data: { state },
    style: {
      stroke, strokeWidth: muted ? 1.5 : 2.25,
      strokeDasharray: state === 'next' ? '5 4' : state === 'inactive' || edge.dashed ? '3 5' : undefined,
    },
    markerEnd: { type: MarkerType.ArrowClosed, markerUnits: 'userSpaceOnUse', color: stroke, width: 12, height: 12 },
  };
}

const RouteEdge = React.memo(function RouteEdge(props: EdgeProps) {
  const zoom = useStore(s => s.transform[2]);
  const gap = props.targetY - props.sourceY;
  const [standardPath, standardX, labelY] = getSmoothStepPath({
    ...props, borderRadius: 10, offset: gap > 0 ? Math.min(18, gap / 4) : 18,
  });
  const lane = props.data?.laneX;
  const bypass = typeof lane === 'number' && gap > 100;
  const labelX = bypass ? lane : standardX;
  let path = standardPath;
  if (bypass) {
    const { sourceX: sx, sourceY: sy, targetX: tx, targetY: ty } = props;
    const top = sy + 26, bottom = ty - 26;
    const a = Math.sign(lane - sx) * Math.min(10, Math.abs(lane - sx) / 2);
    const b = Math.sign(tx - lane) * Math.min(10, Math.abs(tx - lane) / 2);
    path = `M${sx} ${sy} V${top - 10} Q${sx} ${top} ${sx + a} ${top} H${lane - a} Q${lane} ${top} ${lane} ${top + 10}
      V${bottom - 10} Q${lane} ${bottom} ${lane + b} ${bottom} H${tx - b} Q${tx} ${bottom} ${tx} ${bottom + 10} V${ty}`;
  }
  const { id, markerEnd, markerStart, style, label, labelStyle, labelShowBg, labelBgStyle,
    labelBgPadding, labelBgBorderRadius, interactionWidth } = props;
  const straight = !bypass && Math.abs(props.sourceX - props.targetX) < 2 && gap > 0;
  const short = straight && gap < 16;
  const hitWidth = Math.min(64, (interactionWidth ?? 24) / zoom);
  return (
    <>
      {/* Give vertical paths a nonzero hit box even when their SVG bounds have zero width. */}
      {straight && !short && <rect x={props.sourceX - hitWidth / 2} y={props.sourceY}
        width={hitWidth} height={gap} fill="transparent" pointerEvents="all" aria-hidden="true" />}
      <BaseEdge {...{ id, markerStart, style, label, labelStyle, labelShowBg, labelBgStyle,
        labelBgPadding, labelBgBorderRadius, interactionWidth: hitWidth, labelX, labelY }}
        markerEnd={short ? undefined : markerEnd} path={path} />
      {props.data?.state === 'live' && !short && (
        <path d={path} className="run-current" pathLength={100} aria-hidden="true"
          pointerEvents="none" fill="none" strokeLinecap="round" />
      )}
    </>
  );
});

export const runEdgeTypes = { route: RouteEdge };
