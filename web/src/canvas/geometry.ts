import type { CanvasSide } from './types';

export const CANVAS_ZOOM_MIN = 0.1;
export const CANVAS_ZOOM_MAX = 2;
export const CANVAS_GRID_SIZE = 24;
export const CANVAS_FIT_PADDING = 48;
export const EDGE_CONTROL_MIN = 40;
export const EDGE_CONTROL_FACTOR = 0.4;
export const EDGE_ARROW_SIZE = 9;

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(CANVAS_ZOOM_MAX, Math.max(CANVAS_ZOOM_MIN, zoom));
}

export function worldToScreen(point: Point, view: Viewport): Point {
  return { x: view.x + point.x * view.zoom, y: view.y + point.y * view.zoom };
}

export function screenToWorld(point: Point, view: Viewport): Point {
  const zoom = view.zoom || 1;
  return { x: (point.x - view.x) / zoom, y: (point.y - view.y) / zoom };
}

/** Zoom around a screen-space anchor (the cursor or the viewport center). */
export function zoomAtPoint(view: Viewport, screenPoint: Point, nextZoom: number): Viewport {
  const zoom = clampZoom(nextZoom);
  if (zoom === view.zoom) return view;
  const world = screenToWorld(screenPoint, view);
  return {
    zoom,
    x: screenPoint.x - world.x * zoom,
    y: screenPoint.y - world.y * zoom,
  };
}

export function sidePoint(rect: Rect, side: CanvasSide): Point {
  switch (side) {
    case 'top':
      return { x: rect.x + rect.width / 2, y: rect.y };
    case 'right':
      return { x: rect.x + rect.width, y: rect.y + rect.height / 2 };
    case 'bottom':
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height };
    case 'left':
      return { x: rect.x, y: rect.y + rect.height / 2 };
  }
}

/** Outward normal of a card side. */
export function sideNormal(side: CanvasSide): Point {
  switch (side) {
    case 'top':
      return { x: 0, y: -1 };
    case 'right':
      return { x: 1, y: 0 };
    case 'bottom':
      return { x: 0, y: 1 };
    case 'left':
      return { x: -1, y: 0 };
  }
}

/** Bezier control handle length: max(40, dist * 0.4) world units. */
export function controlOffset(from: Point, to: Point): number {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  return Math.max(EDGE_CONTROL_MIN, distance * EDGE_CONTROL_FACTOR);
}

export interface EdgeCurve {
  start: Point;
  end: Point;
  c1: Point;
  c2: Point;
}

export function computeEdgeCurve(
  start: Point,
  fromSide: CanvasSide,
  end: Point,
  toSide: CanvasSide,
): EdgeCurve {
  const offset = controlOffset(start, end);
  const n1 = sideNormal(fromSide);
  const n2 = sideNormal(toSide);
  return {
    start,
    end,
    c1: { x: start.x + n1.x * offset, y: start.y + n1.y * offset },
    c2: { x: end.x + n2.x * offset, y: end.y + n2.y * offset },
  };
}

/** Control points only (alias kept for callers that just need the handles). */
export function edgeControlPoints(
  start: Point,
  fromSide: CanvasSide,
  end: Point,
  toSide: CanvasSide,
): { c1: Point; c2: Point } {
  const { c1, c2 } = computeEdgeCurve(start, fromSide, end, toSide);
  return { c1, c2 };
}

export function cubicPoint(curve: EdgeCurve, t: number): Point {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return {
    x: a * curve.start.x + b * curve.c1.x + c * curve.c2.x + d * curve.end.x,
    y: a * curve.start.y + b * curve.c1.y + c * curve.c2.y + d * curve.end.y,
  };
}

export function edgeMidpoint(curve: EdgeCurve): Point {
  return cubicPoint(curve, 0.5);
}

export function edgePath(curve: EdgeCurve): string {
  return `M ${curve.start.x} ${curve.start.y} C ${curve.c1.x} ${curve.c1.y}, ${curve.c2.x} ${curve.c2.y}, ${curve.end.x} ${curve.end.y}`;
}

/** Unit direction of the curve as it arrives at its end anchor. */
export function edgeEndDirection(curve: EdgeCurve): Point {
  const dx = curve.end.x - curve.c2.x;
  const dy = curve.end.y - curve.c2.y;
  const length = Math.hypot(dx, dy);
  if (length < 0.000001) return { x: 0, y: 0 };
  return { x: dx / length, y: dy / length };
}

/** SVG polygon points for the filled arrow head at the target end. */
export function edgeArrowPoints(curve: EdgeCurve, size = EDGE_ARROW_SIZE): string {
  const dir = edgeEndDirection(curve);
  const tip = curve.end;
  const baseX = tip.x - dir.x * size;
  const baseY = tip.y - dir.y * size;
  const perpX = -dir.y * (size * 0.55);
  const perpY = dir.x * (size * 0.55);
  const left = { x: baseX + perpX, y: baseY + perpY };
  const right = { x: baseX - perpX, y: baseY - perpY };
  return `${tip.x},${tip.y} ${left.x},${left.y} ${right.x},${right.y}`;
}

export function boundsOfRects(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const rect of rects) {
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Fit every card into the viewport, centered, clamped to 10%–200%. */
export function fitView(
  rects: Rect[],
  viewportWidth: number,
  viewportHeight: number,
  padding = CANVAS_FIT_PADDING,
  maxZoom = CANVAS_ZOOM_MAX,
): Viewport {
  const safeWidth = Math.max(0, viewportWidth);
  const safeHeight = Math.max(0, viewportHeight);
  const bounds = boundsOfRects(rects);
  if (!bounds) {
    return { x: safeWidth / 2, y: safeHeight / 2, zoom: 1 };
  }
  const availableWidth = Math.max(1, safeWidth - padding * 2);
  const availableHeight = Math.max(1, safeHeight - padding * 2);
  const rawZoom = Math.min(
    availableWidth / Math.max(1, bounds.width),
    availableHeight / Math.max(1, bounds.height),
  );
  const zoom = clampZoom(Math.min(rawZoom, maxZoom));
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  return {
    zoom,
    x: safeWidth / 2 - centerX * zoom,
    y: safeHeight / 2 - centerY * zoom,
  };
}

export function snapToGrid(point: Point, grid = CANVAS_GRID_SIZE): Point {
  return {
    x: Math.round(point.x / grid) * grid,
    y: Math.round(point.y / grid) * grid,
  };
}

export function pointInRect(point: Point, rect: Rect): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

function distanceToSegment(
  point: Point,
  a: Point,
  b: Point,
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  let t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(point.x - projX, point.y - projY);
}

export function nearestSide(rect: Rect, point: Point): CanvasSide {
  const sides: CanvasSide[] = ['top', 'right', 'bottom', 'left'];
  const segments: Record<CanvasSide, [Point, Point]> = {
    top: [
      { x: rect.x, y: rect.y },
      { x: rect.x + rect.width, y: rect.y },
    ],
    right: [
      { x: rect.x + rect.width, y: rect.y },
      { x: rect.x + rect.width, y: rect.y + rect.height },
    ],
    bottom: [
      { x: rect.x, y: rect.y + rect.height },
      { x: rect.x + rect.width, y: rect.y + rect.height },
    ],
    left: [
      { x: rect.x, y: rect.y },
      { x: rect.x, y: rect.y + rect.height },
    ],
  };
  let best: CanvasSide = 'top';
  let bestDistance = Infinity;
  for (const side of sides) {
    const [a, b] = segments[side];
    const distance = distanceToSegment(point, a, b);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = side;
    }
  }
  return best;
}

/**
 * Compute a resized rect for an edge/corner drag. The opposite edge/corner is
 * the anchor. When `aspect` is given (image cards), the ratio is preserved
 * unless the caller decides otherwise (Shift breaks it).
 */
export function resizeRect(
  start: Rect,
  direction: ResizeDirection,
  dx: number,
  dy: number,
  minWidth: number,
  minHeight: number,
  aspect?: number,
): Rect {
  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;

  if (direction.includes('e')) right += dx;
  if (direction.includes('w')) left += dx;
  if (direction.includes('s')) bottom += dy;
  if (direction.includes('n')) top += dy;

  if (right - left < minWidth) {
    if (direction.includes('w')) left = right - minWidth;
    else right = left + minWidth;
  }
  if (bottom - top < minHeight) {
    if (direction.includes('n')) top = bottom - minHeight;
    else bottom = top + minHeight;
  }

  if (aspect && aspect > 0) {
    const horizontal = direction.includes('e') || direction.includes('w');
    const vertical = direction.includes('n') || direction.includes('s');

    if (horizontal && !vertical) {
      let width = Math.max(minWidth, right - left);
      let height = width / aspect;
      if (height < minHeight) {
        height = minHeight;
        width = height * aspect;
      }
      if (direction.includes('w')) left = right - width;
      else right = left + width;
      const centerY = start.y + start.height / 2;
      top = centerY - height / 2;
      bottom = centerY + height / 2;
    } else if (vertical && !horizontal) {
      let height = Math.max(minHeight, bottom - top);
      let width = height * aspect;
      if (width < minWidth) {
        width = minWidth;
        height = width / aspect;
      }
      if (direction.includes('n')) top = bottom - height;
      else bottom = top + height;
      const centerX = start.x + start.width / 2;
      left = centerX - width / 2;
      right = centerX + width / 2;
    } else {
      // Corner drag: width drives the ratio, the opposite corner is anchored.
      let width = Math.max(minWidth, right - left);
      let height = width / aspect;
      if (height < minHeight) {
        height = minHeight;
        width = height * aspect;
      }
      if (direction.includes('w')) left = right - width;
      else right = left + width;
      if (direction.includes('n')) top = bottom - height;
      else bottom = top + height;
    }
  }

  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.max(1, Math.round(right - left)),
    height: Math.max(1, Math.round(bottom - top)),
  };
}
