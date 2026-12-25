import { useEffect, useMemo, useRef, useState } from 'react';
import { resolveCanvasColor } from './colors';
import {
  computeEdgeCurve,
  edgeArrowPoints,
  edgeMidpoint,
  edgePath,
  sidePoint,
} from './geometry';
import type { Point } from './geometry';
import { oppositeSide } from './types';
import type { CanvasEdge, CanvasNode, CanvasSide } from './types';

export interface ConnectDraft {
  fromNode: string;
  fromSide: CanvasSide;
  to: Point;
  target: { nodeId: string; side: CanvasSide } | null;
}

interface CanvasEdgesProps {
  nodesById: Map<string, CanvasNode>;
  edges: CanvasEdge[];
  selectedEdgeId: string | null;
  editingEdgeId: string | null;
  connectDraft: ConnectDraft | null;
  onSelectEdge: (id: string) => void;
  onEditEdge: (id: string) => void;
  onCommitLabel: (id: string, label: string) => void;
}

interface RenderedEdge {
  edge: CanvasEdge;
  path: string;
  arrow: string;
  midpoint: Point;
  color: string | null;
}

function EdgeLabelEditor({
  initial,
  left,
  top,
  onCommit,
}: {
  initial: string;
  left: number;
  top: number;
  onCommit: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const doneRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const commit = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCommit(value);
  };

  return (
    <input
      ref={inputRef}
      type="text"
      className="topaz-canvas-edge-label-input"
      aria-label="edge label"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={commit}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerMove={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault();
          commit();
        }
      }}
      style={{ left: `${left}px`, top: `${top}px` }}
    />
  );
}

/**
 * SVG edge layer (curves, arrowheads, fat hit paths) plus HTML labels, both
 * rendered inside the transformed world coordinate space.
 */
export function CanvasEdges({
  nodesById,
  edges,
  selectedEdgeId,
  editingEdgeId,
  connectDraft,
  onSelectEdge,
  onEditEdge,
  onCommitLabel,
}: CanvasEdgesProps) {
  const rendered = useMemo<RenderedEdge[]>(() => {
    const out: RenderedEdge[] = [];
    for (const edge of edges) {
      const fromNode = nodesById.get(edge.fromNode);
      const toNode = nodesById.get(edge.toNode);
      if (!fromNode || !toNode) continue;
      const fromSide: CanvasSide = edge.fromSide ?? 'right';
      const toSide: CanvasSide = edge.toSide ?? 'left';
      const start = sidePoint(fromNode, fromSide);
      const end = sidePoint(toNode, toSide);
      const curve = computeEdgeCurve(start, fromSide, end, toSide);
      const color =
        resolveCanvasColor(edge.color) ?? resolveCanvasColor(fromNode.color) ?? null;
      out.push({
        edge,
        path: edgePath(curve),
        arrow: edgeArrowPoints(curve),
        midpoint: edgeMidpoint(curve),
        color,
      });
    }
    return out;
  }, [edges, nodesById]);

  const draftPath = useMemo(() => {
    if (!connectDraft) return null;
    const source = nodesById.get(connectDraft.fromNode);
    if (!source) return null;
    const start = sidePoint(source, connectDraft.fromSide);
    const toSide =
      connectDraft.target?.side ?? oppositeSide(connectDraft.fromSide);
    const curve = computeEdgeCurve(start, connectDraft.fromSide, connectDraft.to, toSide);
    return edgePath(curve);
  }, [connectDraft, nodesById]);

  return (
    <>
      <svg className="topaz-canvas-edges" aria-hidden="true">
        {rendered.map(({ edge, path, arrow, color }) => {
          const selected = edge.id === selectedEdgeId;
          return (
            <g
              key={edge.id}
              data-edge-id={edge.id}
              data-selected={selected ? 'true' : 'false'}
            >
              <path
                className="topaz-canvas-edge-line"
                d={path}
                data-selected={selected ? 'true' : 'false'}
                style={
                  color && !selected ? { stroke: color, opacity: 0.8 } : undefined
                }
              />
              <polygon
                className="topaz-canvas-edge-arrow"
                points={arrow}
                data-selected={selected ? 'true' : 'false'}
                style={
                  color && !selected ? { fill: color, opacity: 0.8 } : undefined
                }
              />
              <path
                className="topaz-canvas-edge-hit"
                d={path}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectEdge(edge.id);
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  onEditEdge(edge.id);
                }}
              />
            </g>
          );
        })}
        {draftPath ? <path className="topaz-canvas-edge-draft" d={draftPath} /> : null}
      </svg>
      <div className="topaz-canvas-edge-labels">
        {rendered.map(({ edge, midpoint }) => {
          if (editingEdgeId === edge.id) {
            return (
              <EdgeLabelEditor
                key={`editor-${edge.id}`}
                initial={edge.label ?? ''}
                left={midpoint.x}
                top={midpoint.y}
                onCommit={(value) => onCommitLabel(edge.id, value)}
              />
            );
          }
          if (!edge.label) return null;
          return (
            <button
              key={`label-${edge.id}`}
              type="button"
              className="topaz-canvas-edge-label"
              data-selected={edge.id === selectedEdgeId ? 'true' : 'false'}
              style={{ left: `${midpoint.x}px`, top: `${midpoint.y}px` }}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onSelectEdge(edge.id)}
              onDoubleClick={(event) => {
                event.stopPropagation();
                onEditEdge(edge.id);
              }}
            >
              {edge.label}
            </button>
          );
        })}
      </div>
    </>
  );
}
