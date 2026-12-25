import { describe, expect, it } from 'vitest';
import {
  CANVAS_ZOOM_MAX,
  CANVAS_ZOOM_MIN,
  boundsOfRects,
  clampZoom,
  computeEdgeCurve,
  cubicPoint,
  edgeArrowPoints,
  edgeMidpoint,
  edgePath,
  fitView,
  nearestSide,
  pointInRect,
  resizeRect,
  screenToWorld,
  sidePoint,
  snapToGrid,
  worldToScreen,
  zoomAtPoint,
} from './geometry';

describe('canvas geometry', () => {
  it('converts between screen and world coordinates', () => {
    const view = { x: 120, y: -40, zoom: 1.5 };
    const world = { x: 200, y: 80 };
    const screen = worldToScreen(world, view);
    expect(screen).toEqual({ x: 120 + 200 * 1.5, y: -40 + 80 * 1.5 });
    expect(screenToWorld(screen, view)).toEqual(world);
  });

  it('clamps zoom to the 10%-200% range', () => {
    expect(clampZoom(0.01)).toBe(CANVAS_ZOOM_MIN);
    expect(clampZoom(10)).toBe(CANVAS_ZOOM_MAX);
    expect(clampZoom(1.25)).toBe(1.25);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  it('zooms around the cursor, keeping the world point under it fixed', () => {
    const view = { x: 50, y: 20, zoom: 1 };
    const cursor = { x: 300, y: 200 };
    const before = screenToWorld(cursor, view);
    const next = zoomAtPoint(view, cursor, 2);
    expect(next.zoom).toBe(2);
    expect(screenToWorld(cursor, next).x).toBeCloseTo(before.x, 6);
    expect(screenToWorld(cursor, next).y).toBeCloseTo(before.y, 6);
    // Clamped values still anchor the cursor.
    const clamped = zoomAtPoint(view, cursor, 100);
    expect(clamped.zoom).toBe(CANVAS_ZOOM_MAX);
    expect(screenToWorld(cursor, clamped).x).toBeCloseTo(before.x, 6);
  });

  it('finds side points and normals', () => {
    const rect = { x: 10, y: 20, width: 100, height: 60 };
    expect(sidePoint(rect, 'top')).toEqual({ x: 60, y: 20 });
    expect(sidePoint(rect, 'right')).toEqual({ x: 110, y: 50 });
    expect(sidePoint(rect, 'bottom')).toEqual({ x: 60, y: 80 });
    expect(sidePoint(rect, 'left')).toEqual({ x: 10, y: 50 });
  });

  it('computes bezier control points with max(40, dist * 0.4)', () => {
    const far = computeEdgeCurve(
      { x: 0, y: 50 },
      'right',
      { x: 300, y: 50 },
      'left',
    );
    expect(far.c1).toEqual({ x: 120, y: 50 });
    expect(far.c2).toEqual({ x: 180, y: 50 });
    expect(edgePath(far)).toContain('C 120 50, 180 50, 300 50');

    const near = computeEdgeCurve(
      { x: 0, y: 0 },
      'bottom',
      { x: 20, y: 10 },
      'top',
    );
    expect(near.c1).toEqual({ x: 0, y: 40 });
    expect(near.c2).toEqual({ x: 20, y: -30 });
  });

  it('evaluates the cubic curve midpoint and path', () => {
    const curve = computeEdgeCurve(
      { x: 0, y: 50 },
      'right',
      { x: 300, y: 50 },
      'left',
    );
    expect(cubicPoint(curve, 0)).toEqual(curve.start);
    expect(cubicPoint(curve, 1)).toEqual(curve.end);
    expect(edgeMidpoint(curve)).toEqual({ x: 150, y: 50 });
    expect(edgePath(curve)).toBe('M 0 50 C 120 50, 180 50, 300 50');
  });

  it('puts the arrow head tip at the target side point', () => {
    const curve = computeEdgeCurve(
      { x: 0, y: 0 },
      'right',
      { x: 200, y: 100 },
      'left',
    );
    const points = edgeArrowPoints(curve);
    const [tipX, tipY] = points.split(' ')[0].split(',').map(Number);
    expect(tipX).toBe(curve.end.x);
    expect(tipY).toBe(curve.end.y);
    // Direction points into the target (rightward for a left-side target).
    const baseCenterX =
      (Number(points.split(' ')[1].split(',')[0]) +
        Number(points.split(' ')[2].split(',')[0])) /
      2;
    expect(baseCenterX).toBeLessThan(curve.end.x);
  });

  it('fits all cards into the viewport', () => {
    expect(fitView([], 800, 600)).toEqual({ x: 400, y: 300, zoom: 1 });
    const rects = [
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 300, y: 100, width: 100, height: 100 },
    ];
    const view = fitView(rects, 800, 600, 48);
    expect(view.zoom).toBeCloseTo(704 / 400, 6);
    expect(view.x).toBeCloseTo(800 / 2 - 200 * view.zoom, 6);
    expect(view.y).toBeCloseTo(600 / 2 - 100 * view.zoom, 6);
    // The full bounds land inside the padded viewport.
    const topLeft = worldToScreen({ x: 0, y: 0 }, view);
    const bottomRight = worldToScreen({ x: 400, y: 200 }, view);
    expect(topLeft.x).toBeGreaterThanOrEqual(48 - 1e-6);
    expect(topLeft.y).toBeGreaterThanOrEqual(48 - 1e-6);
    expect(bottomRight.x).toBeLessThanOrEqual(800 - 48 + 1e-6);
    expect(bottomRight.y).toBeLessThanOrEqual(600 - 48 + 1e-6);
  });

  it('clamps fit zoom to the allowed range', () => {
    const huge = fitView([{ x: 0, y: 0, width: 100000, height: 100000 }], 800, 600);
    expect(huge.zoom).toBe(CANVAS_ZOOM_MIN);
    const tiny = fitView([{ x: 0, y: 0, width: 10, height: 10 }], 800, 600);
    expect(tiny.zoom).toBe(CANVAS_ZOOM_MAX);
    // Callers can cap fit zoom (the canvas opens without magnifying past 100%).
    const capped = fitView([{ x: 0, y: 0, width: 10, height: 10 }], 800, 600, 48, 1);
    expect(capped.zoom).toBe(1);
    expect(capped.x).toBe(395);
    expect(capped.y).toBe(295);
  });

  it('computes bounds of rects', () => {
    expect(boundsOfRects([])).toBeNull();
    expect(
      boundsOfRects([
        { x: -10, y: 20, width: 30, height: 40 },
        { x: 50, y: -5, width: 20, height: 10 },
      ]),
    ).toEqual({ x: -10, y: -5, width: 80, height: 65 });
  });

  it('snaps points to the grid', () => {
    expect(snapToGrid({ x: 35, y: -13 }, 24)).toEqual({ x: 24, y: -24 });
    expect(snapToGrid({ x: 12, y: 12 }, 24)).toEqual({ x: 24, y: 24 });
  });

  it('finds the nearest side to a point', () => {
    const rect = { x: 0, y: 0, width: 200, height: 100 };
    expect(nearestSide(rect, { x: 100, y: -10 })).toBe('top');
    expect(nearestSide(rect, { x: 210, y: 50 })).toBe('right');
    expect(nearestSide(rect, { x: 100, y: 110 })).toBe('bottom');
    expect(nearestSide(rect, { x: -10, y: 50 })).toBe('left');
  });

  it('detects points inside rects', () => {
    const rect = { x: 10, y: 10, width: 100, height: 50 };
    expect(pointInRect({ x: 10, y: 10 }, rect)).toBe(true);
    expect(pointInRect({ x: 110, y: 60 }, rect)).toBe(true);
    expect(pointInRect({ x: 111, y: 30 }, rect)).toBe(false);
  });

  describe('resizeRect', () => {
    const start = { x: 100, y: 100, width: 200, height: 100 };

    it('resizes edges while anchoring the opposite edge', () => {
      expect(resizeRect(start, 'e', 40, 10, 50, 40)).toEqual({
        x: 100,
        y: 100,
        width: 240,
        height: 100,
      });
      expect(resizeRect(start, 'w', 40, 0, 50, 40)).toEqual({
        x: 140,
        y: 100,
        width: 160,
        height: 100,
      });
      expect(resizeRect(start, 'n', 0, 20, 50, 40)).toEqual({
        x: 100,
        y: 120,
        width: 200,
        height: 80,
      });
      expect(resizeRect(start, 's', 0, -30, 50, 40)).toEqual({
        x: 100,
        y: 100,
        width: 200,
        height: 70,
      });
    });

    it('clamps to minimum size', () => {
      expect(resizeRect(start, 'e', -500, 0, 120, 60)).toEqual({
        x: 100,
        y: 100,
        width: 120,
        height: 100,
      });
      expect(resizeRect(start, 'w', 500, 0, 120, 60)).toEqual({
        x: 180,
        y: 100,
        width: 120,
        height: 100,
      });
      expect(resizeRect(start, 'n', 0, 500, 120, 60)).toEqual({
        x: 100,
        y: 140,
        width: 200,
        height: 60,
      });
    });

    it('resizes corners with the opposite corner anchored', () => {
      expect(resizeRect(start, 'se', 50, 25, 50, 40)).toEqual({
        x: 100,
        y: 100,
        width: 250,
        height: 125,
      });
      expect(resizeRect(start, 'nw', 50, 25, 50, 40)).toEqual({
        x: 150,
        y: 125,
        width: 150,
        height: 75,
      });
    });

    it('preserves aspect ratio for image cards', () => {
      // 200x100 => aspect 2
      const east = resizeRect(start, 'e', 100, 0, 140, 100, 2);
      expect(east.width / east.height).toBeCloseTo(2, 5);
      expect(east.x).toBe(100);
      expect(east.height).toBe(150);
      // Vertical center stays anchored for edge drags.
      expect(east.y).toBe(75);

      const corner = resizeRect(start, 'se', 100, 0, 140, 100, 2);
      expect(corner.width / corner.height).toBeCloseTo(2, 5);
      expect(corner.x).toBe(100);
      expect(corner.y).toBe(100);

      // Shift (no aspect) breaks the ratio.
      const free = resizeRect(start, 'se', 100, 0, 140, 100);
      expect(free.width).toBe(300);
      expect(free.height).toBe(100);
    });

    it('keeps connector side points attached after a resize', () => {
      const resized = resizeRect(start, 'se', 80, 60, 50, 40);
      expect(sidePoint(resized, 'right')).toEqual({
        x: resized.x + resized.width,
        y: resized.y + resized.height / 2,
      });
      expect(sidePoint(resized, 'bottom')).toEqual({
        x: resized.x + resized.width / 2,
        y: resized.y + resized.height,
      });
    });
  });
});
