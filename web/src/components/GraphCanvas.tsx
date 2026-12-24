import { useCallback, useEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
} from 'd3-force';
import type {
  ForceCollide,
  ForceLink,
  ForceManyBody,
  ForceX,
  ForceY,
  Simulation,
  SimulationLinkDatum,
  SimulationNodeDatum,
} from 'd3-force';
import { clamp, colorForNode, labelOpacity, nodeBaseRadius } from '../lib/graph';
import type {
  GraphSettings,
  GraphNode,
  VisibleGraph,
} from '../lib/graph';

interface SimNode extends GraphNode, SimulationNodeDatum {
  degree: number;
  radius: number;
  groupColor: string | null;
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  source: SimNode | string;
  target: SimNode | string;
  kind: string;
}

interface ShapeColors {
  accent: string;
  accentRing: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  borderStrong: string;
  bgEditor: string;
  bgElevated: string;
  danger: string;
  fontUi: string;
}

const EMPTY_COLORS: ShapeColors = {
  accent: '',
  accentRing: '',
  textPrimary: '',
  textSecondary: '',
  textMuted: '',
  borderStrong: '',
  bgEditor: '',
  bgElevated: '',
  danger: '',
  fontUi: '',
};

function readColors(element: HTMLElement): ShapeColors {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
    accent: read('--accent'),
    accentRing: read('--accent-ring'),
    textPrimary: read('--text-primary'),
    textSecondary: read('--text-secondary'),
    textMuted: read('--text-muted'),
    borderStrong: read('--border-strong'),
    bgEditor: read('--bg-editor'),
    bgElevated: read('--bg-elevated'),
    danger: read('--danger'),
    fontUi: read('--font-ui'),
  };
}

const CENTER_FORCE_FACTOR = 0.03;
const REPEL_FORCE_FACTOR = 24;

function screenRadius(node: SimNode, scale: number): number {
  return node.radius * (0.8 + 0.2 * clamp(scale, 0.4, 1.8));
}

function seedPosition(index: number): { x: number; y: number } {
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const radius = 32 * Math.sqrt(index + 1);
  const angle = index * goldenAngle;
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

function endpointId(endpoint: SimNode | string): string {
  return typeof endpoint === 'string' ? endpoint : endpoint.id;
}

function applyNodeSettings(nodes: SimNode[], settings: GraphSettings): void {
  for (const node of nodes) {
    node.radius = nodeBaseRadius(node.degree, settings.nodeSizeMultiplier);
    node.groupColor = colorForNode(node, settings.colorGroups);
  }
}

interface DragState {
  kind: 'node' | 'pan';
  startX: number;
  startY: number;
  moved: boolean;
  viewX: number;
  viewY: number;
  node: SimNode | null;
}

interface GraphCanvasProps {
  visible: VisibleGraph;
  settings: GraphSettings;
  onOpenNote: (path: string) => void;
  onScaleChange: (scale: number) => void;
  animateSignal: number;
}

export function GraphCanvas({
  visible,
  settings,
  onOpenNote,
  onScaleChange,
  animateSignal,
}: GraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const sizeRef = useRef({ width: 0, height: 0, dpr: 1 });
  const viewRef = useRef({ x: 0, y: 0, k: clamp(settings.scale, 0.05, 20) });
  const nodesRef = useRef<SimNode[]>([]);
  const linksRef = useRef<SimLink[]>([]);
  const simulationRef = useRef<Simulation<SimNode, SimLink> | null>(null);
  const hoverRef = useRef<string | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const colorsRef = useRef<ShapeColors>(EMPTY_COLORS);

  const settingsRef = useRef(settings);
  const visibleRef = useRef(visible);
  const onOpenNoteRef = useRef(onOpenNote);
  const onScaleChangeRef = useRef(onScaleChange);
  const drawRef = useRef<() => void>(() => {});

  useEffect(() => {
    settingsRef.current = settings;
    visibleRef.current = visible;
    onOpenNoteRef.current = onOpenNote;
    onScaleChangeRef.current = onScaleChange;
  }, [onOpenNote, onScaleChange, settings, visible]);

  const getNodeAt = useCallback((canvasX: number, canvasY: number): SimNode | null => {
    const { k, x: viewX, y: viewY } = viewRef.current;
    const nodes = nodesRef.current;
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const node = nodes[index];
      if (node.x == null || node.y == null) continue;
      const sx = viewX + node.x * k;
      const sy = viewY + node.y * k;
      const radius = screenRadius(node, k) + 4;
      const dx = canvasX - sx;
      const dy = canvasY - sy;
      if (dx * dx + dy * dy <= radius * radius) return node;
    }
    return null;
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width, height, dpr } = sizeRef.current;
    if (width === 0 || height === 0) return;

    const currentSettings = settingsRef.current;
    const colors = colorsRef.current;
    const view = viewRef.current;
    const nodes = nodesRef.current;
    const links = linksRef.current;
    const hoverId = hoverRef.current;
    const neighbors = hoverId
      ? visibleRef.current.neighbors.get(hoverId) ?? new Set<string>()
      : null;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const toScreenX = (x: number) => view.x + x * view.k;
    const toScreenY = (y: number) => view.y + y * view.k;
    const nodeAlpha = (id: string) => {
      if (!hoverId) return 1;
      if (id === hoverId) return 1;
      if (neighbors?.has(id)) return 1;
      return 0.16;
    };

    ctx.lineCap = 'round';

    // Links
    for (const link of links) {
      if (typeof link.source === 'string' || typeof link.target === 'string') continue;
      const source = link.source;
      const target = link.target;
      if (
        source.x == null ||
        source.y == null ||
        target.x == null ||
        target.y == null
      ) {
        continue;
      }
      const highlighted = Boolean(
        hoverId && (source.id === hoverId || target.id === hoverId),
      );
      const dimmed = Boolean(hoverId && !highlighted);
      const sx = toScreenX(source.x);
      const sy = toScreenY(source.y);
      const tx = toScreenX(target.x);
      const ty = toScreenY(target.y);
      const dx = tx - sx;
      const dy = ty - sy;
      const length = Math.hypot(dx, dy);
      if (length < 0.5) continue;
      const ux = dx / length;
      const uy = dy / length;
      const targetRadius = screenRadius(target, view.k);
      const headLength =
        Math.max(4.5, 6 * clamp(currentSettings.lineSizeMultiplier, 0.5, 2)) *
        clamp(view.k, 0.75, 1.35);
      const edgeX = tx - ux * (targetRadius + 1);
      const edgeY = ty - uy * (targetRadius + 1);
      const lineEndX = currentSettings.showArrow ? edgeX - ux * headLength : tx;
      const lineEndY = currentSettings.showArrow ? edgeY - uy * headLength : ty;

      ctx.globalAlpha = dimmed
        ? 0.08
        : 0.42 * (highlighted ? 1.5 : 1);
      ctx.strokeStyle = highlighted ? colors.accent : colors.borderStrong;
      ctx.lineWidth = Math.max(
        0.5,
        currentSettings.lineSizeMultiplier * clamp(view.k, 0.55, 1.5),
      );
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(lineEndX, lineEndY);
      ctx.stroke();

      if (currentSettings.showArrow) {
        const perpX = -uy * headLength * 0.45;
        const perpY = ux * headLength * 0.45;
        const baseX = edgeX - ux * headLength;
        const baseY = edgeY - uy * headLength;
        ctx.beginPath();
        ctx.moveTo(edgeX, edgeY);
        ctx.lineTo(baseX + perpX, baseY + perpY);
        ctx.lineTo(baseX - perpX, baseY - perpY);
        ctx.closePath();
        ctx.fillStyle = highlighted ? colors.accent : colors.borderStrong;
        ctx.fill();
      }
    }

    // Labels
    const labelAlpha = labelOpacity(
      view.k,
      currentSettings.textFadeMultiplier,
    );
    if (labelAlpha > 0.01) {
      ctx.font = `500 12px ${colors.fontUi}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const node of nodes) {
        if (node.x == null || node.y == null) continue;
        const alpha = nodeAlpha(node.id) * labelAlpha;
        if (alpha < 0.02) continue;
        const sx = toScreenX(node.x);
        const sy = toScreenY(node.y) + screenRadius(node, view.k) + 6;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 3;
        ctx.strokeStyle = colors.bgEditor;
        ctx.strokeText(node.label, sx, sy);
        ctx.fillStyle =
          node.id === hoverId ? colors.accent : colors.textSecondary;
        ctx.fillText(node.label, sx, sy);
      }
    }

    // Nodes
    for (const node of nodes) {
      if (node.x == null || node.y == null) continue;
      const sx = toScreenX(node.x);
      const sy = toScreenY(node.y);
      const radius = screenRadius(node, view.k);
      const alpha = nodeAlpha(node.id);
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      const fallbackColor =
        node.kind === 'tag'
          ? colors.accent
          : node.kind === 'unresolved'
            ? colors.danger
            : node.kind === 'attachment'
              ? colors.textMuted
              : colors.textSecondary;
      ctx.fillStyle =
        node.id === hoverId ? colors.accent : node.groupColor ?? fallbackColor;
      ctx.fill();

      if (node.id !== hoverId && neighbors?.has(node.id)) {
        ctx.beginPath();
        ctx.arc(sx, sy, radius + 2.5, 0, Math.PI * 2);
        ctx.strokeStyle = colors.accentRing;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    ctx.globalAlpha = 1;
  }, []);

  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);

  // Size the canvas and keep the world origin centered.
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(1, Math.floor(rect.width));
      const height = Math.max(1, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const previous = sizeRef.current;
      if (previous.width === 0 || previous.height === 0) {
        viewRef.current.x = width / 2;
        viewRef.current.y = height / 2;
      } else {
        viewRef.current.x += (width - previous.width) / 2;
        viewRef.current.y += (height - previous.height) / 2;
      }
      sizeRef.current = { width, height, dpr };
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      colorsRef.current = readColors(container);
      drawRef.current();
    };

    resize();
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(container);
    window.addEventListener('resize', resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, []);

  // Build/rebuild the force simulation when the visible node/link set changes.
  useEffect(() => {
    const previousPositions = new Map<
      string,
      { x: number; y: number; vx: number; vy: number }
    >();
    for (const node of nodesRef.current) {
      if (node.x != null && node.y != null) {
        previousPositions.set(node.id, {
          x: node.x,
          y: node.y,
          vx: node.vx ?? 0,
          vy: node.vy ?? 0,
        });
      }
    }

    const degree = new Map<string, number>();
    for (const link of visible.links) {
      degree.set(link.source, (degree.get(link.source) ?? 0) + 1);
      degree.set(link.target, (degree.get(link.target) ?? 0) + 1);
    }

    const currentSettings = settingsRef.current;
    const simNodes: SimNode[] = visible.nodes.map((node, index) => {
      const previous = previousPositions.get(node.id);
      const position = previous ?? seedPosition(index);
      const nodeDegree = degree.get(node.id) ?? 0;
      return {
        ...node,
        degree: nodeDegree,
        radius: nodeBaseRadius(
          nodeDegree,
          currentSettings.nodeSizeMultiplier,
        ),
        groupColor: colorForNode(node, currentSettings.colorGroups),
        x: position.x,
        y: position.y,
        vx: previous?.vx ?? 0,
        vy: previous?.vy ?? 0,
      };
    });
    const nodeById = new Map(simNodes.map((node) => [node.id, node]));
    const simLinks: SimLink[] = [];
    for (const link of visible.links) {
      const source = nodeById.get(link.source);
      const target = nodeById.get(link.target);
      if (!source || !target) continue;
      simLinks.push({ source, target, kind: link.kind });
    }

    nodesRef.current = simNodes;
    linksRef.current = simLinks;
    hoverRef.current = null;

    const linkForce = forceLink<SimNode, SimLink>(simLinks)
      .id((node) => node.id)
      .distance(currentSettings.linkDistance)
      .strength((link) => {
        const count =
          (degree.get(endpointId(link.source)) ?? 1) ||
          1;
        const targetCount =
          (degree.get(endpointId(link.target)) ?? 1) ||
          1;
        return currentSettings.linkStrength / Math.min(count, targetCount);
      });
    const chargeForce = forceManyBody<SimNode>().strength(
      -currentSettings.repelStrength * REPEL_FORCE_FACTOR,
    );
    const centerX = forceX<SimNode>(0).strength(
      currentSettings.centerStrength * CENTER_FORCE_FACTOR,
    );
    const centerY = forceY<SimNode>(0).strength(
      currentSettings.centerStrength * CENTER_FORCE_FACTOR,
    );
    const collideForce = forceCollide<SimNode>()
      .radius((node) => node.radius + 8)
      .strength(0.9);

    const simulation = forceSimulation<SimNode>(simNodes)
      .force('link', linkForce)
      .force('charge', chargeForce)
      .force('x', centerX)
      .force('y', centerY)
      .force('collide', collideForce)
      .alphaDecay(0.022)
      .velocityDecay(0.35)
      .on('tick', () => drawRef.current());

    if (simNodes.length > 0) {
      simulation.alpha(1).restart();
    } else {
      simulation.stop();
    }
    simulationRef.current = simulation;
    drawRef.current();

    return () => {
      simulation.stop();
      if (simulationRef.current === simulation) {
        simulationRef.current = null;
      }
    };
  }, [visible]);

  // Live-update force and size parameters without resetting node positions.
  useEffect(() => {
    const simulation = simulationRef.current;
    if (!simulation) return;
    const currentSettings = settingsRef.current;

    applyNodeSettings(nodesRef.current, currentSettings);

    const linkForce = simulation.force('link') as
      | ForceLink<SimNode, SimLink>
      | undefined;
    const degree = new Map<string, number>();
    for (const link of linksRef.current) {
      const source = endpointId(link.source);
      const target = endpointId(link.target);
      degree.set(source, (degree.get(source) ?? 0) + 1);
      degree.set(target, (degree.get(target) ?? 0) + 1);
    }
    linkForce
      ?.distance(currentSettings.linkDistance)
      .strength((link) => {
        const source = degree.get(endpointId(link.source)) ?? 1;
        const target = degree.get(endpointId(link.target)) ?? 1;
        return currentSettings.linkStrength / Math.min(source, target);
      });

    (simulation.force('charge') as ForceManyBody<SimNode> | undefined)?.strength(
      -currentSettings.repelStrength * REPEL_FORCE_FACTOR,
    );
    (simulation.force('x') as ForceX<SimNode> | undefined)?.strength(
      currentSettings.centerStrength * CENTER_FORCE_FACTOR,
    );
    (simulation.force('y') as ForceY<SimNode> | undefined)?.strength(
      currentSettings.centerStrength * CENTER_FORCE_FACTOR,
    );
    (simulation.force('collide') as ForceCollide<SimNode> | undefined)?.radius(
      (node) => node.radius + 8,
    );

    if (nodesRef.current.length > 0) {
      simulation.alpha(Math.max(simulation.alpha(), 0.4)).restart();
    }
    drawRef.current();
  }, [
    settings.centerStrength,
    settings.repelStrength,
    settings.linkStrength,
    settings.linkDistance,
    settings.nodeSizeMultiplier,
    settings.colorGroups,
  ]);

  // Display-only settings redraw without reheating the simulation.
  useEffect(() => {
    drawRef.current();
  }, [
    settings.lineSizeMultiplier,
    settings.showArrow,
    settings.textFadeMultiplier,
  ]);

  // Keep the zoom in sync when settings are reset from the panel.
  useEffect(() => {
    viewRef.current.k = clamp(settings.scale, 0.05, 20);
    drawRef.current();
  }, [settings.scale]);

  // Animate button: reheat the simulation.
  useEffect(() => {
    if (animateSignal === 0) return;
    const simulation = simulationRef.current;
    if (simulation && nodesRef.current.length > 0) {
      hoverRef.current = null;
      simulation.alpha(1).restart();
    }
  }, [animateSignal]);

  // Wheel zoom needs a non-passive native listener.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const view = viewRef.current;
      const factor = Math.exp(-event.deltaY * 0.0015);
      const nextK = clamp(view.k * factor, 0.1, 6);
      if (nextK === view.k) return;
      const worldX = (px - view.x) / view.k;
      const worldY = (py - view.y) / view.k;
      view.k = nextK;
      view.x = px - worldX * nextK;
      view.y = py - worldY * nextK;
      drawRef.current();
      onScaleChangeRef.current(nextK);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    canvas.setPointerCapture(event.pointerId);
    const hit = getNodeAt(px, py);
    if (hit) {
      dragRef.current = {
        kind: 'node',
        startX: px,
        startY: py,
        moved: false,
        viewX: viewRef.current.x,
        viewY: viewRef.current.y,
        node: hit,
      };
      if (hit.x != null) hit.fx = hit.x;
      if (hit.y != null) hit.fy = hit.y;
      simulationRef.current?.alphaTarget(0.3).restart();
    } else {
      dragRef.current = {
        kind: 'pan',
        startX: px,
        startY: py,
        moved: false,
        viewX: viewRef.current.x,
        viewY: viewRef.current.y,
        node: null,
      };
    }
    event.preventDefault();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const drag = dragRef.current;
    if (drag?.kind === 'node' && drag.node) {
      if (Math.hypot(px - drag.startX, py - drag.startY) > 3) {
        drag.moved = true;
      }
      const view = viewRef.current;
      drag.node.fx = (px - view.x) / view.k;
      drag.node.fy = (py - view.y) / view.k;
      drawRef.current();
      return;
    }
    if (drag?.kind === 'pan') {
      viewRef.current.x = drag.viewX + (px - drag.startX);
      viewRef.current.y = drag.viewY + (py - drag.startY);
      drawRef.current();
      return;
    }
    const hit = getNodeAt(px, py);
    const nextHover = hit ? hit.id : null;
    canvas.style.cursor = hit ? 'pointer' : 'grab';
    if (hoverRef.current !== nextHover) {
      hoverRef.current = nextHover;
      drawRef.current();
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.kind === 'node' && drag.node) {
      const node = drag.node;
      node.fx = null;
      node.fy = null;
      simulationRef.current?.alphaTarget(0);
      if (!drag.moved && node.kind === 'note' && node.path) {
        onOpenNoteRef.current(node.path);
      }
    }
    drawRef.current();
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas?.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.kind === 'node' && drag.node) {
      drag.node.fx = null;
      drag.node.fy = null;
      simulationRef.current?.alphaTarget(0);
    }
  };

  const handlePointerLeave = () => {
    if (dragRef.current) return;
    if (hoverRef.current !== null) {
      hoverRef.current = null;
      drawRef.current();
    }
  };

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 overflow-hidden"
      data-testid="graph-canvas-wrap"
    >
      <canvas
        ref={canvasRef}
        className="topaz-graph-canvas block h-full w-full"
        aria-label="vault graph"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={handlePointerLeave}
      />
    </div>
  );
}
