import { isCanvasPath as isCanvasFilePath } from '../lib/routes';

export type CanvasSide = 'top' | 'right' | 'bottom' | 'left';
export const CANVAS_SIDES: readonly CanvasSide[] = ['top', 'right', 'bottom', 'left'];

/** Per-card font size (px). Stored as a forward-compatible extra node field. */
export const CANVAS_DEFAULT_FONT_SIZE = 14;
export const CANVAS_FONT_SIZE_MIN = 8;
export const CANVAS_FONT_SIZE_MAX = 48;
export const CANVAS_FONT_SIZE_PRESETS: readonly number[] = [12, 14, 16, 18, 20, 24];

export function clampFontSize(size: number): number {
  if (!Number.isFinite(size)) return CANVAS_DEFAULT_FONT_SIZE;
  return Math.min(CANVAS_FONT_SIZE_MAX, Math.max(CANVAS_FONT_SIZE_MIN, Math.round(size)));
}

export function resolveNodeFontSize(node: CanvasNode): number {
  const raw = node.fontSize;
  if (typeof raw !== 'number') return CANVAS_DEFAULT_FONT_SIZE;
  return clampFontSize(raw);
}

export interface CanvasNode {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  text?: string;
  file?: string;
  subpath?: string;
  /** Optional per-card font size in px (topaz extension, ignored by Obsidian). */
  fontSize?: number;
  [key: string]: unknown;
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: CanvasSide;
  toSide?: CanvasSide;
  color?: string;
  label?: string;
  [key: string]: unknown;
}

export interface CanvasDocument {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  [key: string]: unknown;
}

export type CanvasNodeKind = 'text' | 'note' | 'image' | 'placeholder';

export function isCanvasPath(path: string): boolean {
  return isCanvasFilePath(path);
}

export function isCanvasSide(value: unknown): value is CanvasSide {
  return value === 'top' || value === 'right' || value === 'bottom' || value === 'left';
}

export function oppositeSide(side: CanvasSide): CanvasSide {
  switch (side) {
    case 'top':
      return 'bottom';
    case 'bottom':
      return 'top';
    case 'left':
      return 'right';
    case 'right':
      return 'left';
  }
}

export function nodeKind(node: CanvasNode): CanvasNodeKind {
  if (node.type === 'text') return 'text';
  if (node.type === 'file' && typeof node.file === 'string') {
    return /\.md$/i.test(node.file) ? 'note' : 'image';
  }
  return 'placeholder';
}

export function isPlaceholderNode(node: CanvasNode): boolean {
  return nodeKind(node) === 'placeholder';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeNode(raw: unknown): CanvasNode | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id : null;
  if (!id) return null;
  const type = typeof raw.type === 'string' ? raw.type : 'text';
  const {
    color: rawColor,
    text: rawText,
    file: rawFile,
    subpath: rawSubpath,
    fontSize: rawFontSize,
    ...rest
  } = raw;
  return {
    ...rest,
    id,
    type,
    x: finiteNumber(raw.x, 0),
    y: finiteNumber(raw.y, 0),
    width: Math.max(1, finiteNumber(raw.width, 220)),
    height: Math.max(1, finiteNumber(raw.height, 110)),
    ...(typeof rawColor === 'string' ? { color: rawColor } : {}),
    ...(typeof rawText === 'string' ? { text: rawText } : {}),
    ...(typeof rawFile === 'string' ? { file: rawFile } : {}),
    ...(typeof rawSubpath === 'string' ? { subpath: rawSubpath } : {}),
    ...(typeof rawFontSize === 'number' && Number.isFinite(rawFontSize)
      ? { fontSize: clampFontSize(rawFontSize) }
      : {}),
  };
}

function normalizeEdge(raw: unknown): CanvasEdge | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id : null;
  const fromNode = typeof raw.fromNode === 'string' ? raw.fromNode : null;
  const toNode = typeof raw.toNode === 'string' ? raw.toNode : null;
  if (!id || !fromNode || !toNode) return null;
  const {
    color: rawColor,
    label: rawLabel,
    fromSide: rawFromSide,
    toSide: rawToSide,
    ...rest
  } = raw;
  return {
    ...rest,
    id,
    fromNode,
    toNode,
    ...(isCanvasSide(rawFromSide) ? { fromSide: rawFromSide } : {}),
    ...(isCanvasSide(rawToSide) ? { toSide: rawToSide } : {}),
    ...(typeof rawColor === 'string' ? { color: rawColor } : {}),
    ...(typeof rawLabel === 'string' ? { label: rawLabel } : {}),
  };
}

/**
 * Parse a `.canvas` file while keeping unknown top-level fields, unknown node
 * types and unknown per-node/edge fields intact for a lossless re-save.
 */
export function parseCanvasContent(content: string): CanvasDocument {
  const parsed: unknown = JSON.parse(content);
  if (!isRecord(parsed)) {
    throw new Error('canvas document must be a JSON object');
  }
  const rawNodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
  const rawEdges = Array.isArray(parsed.edges) ? parsed.edges : [];
  const nodes = rawNodes
    .map(normalizeNode)
    .filter((node): node is CanvasNode => node !== null);
  const edges = rawEdges
    .map(normalizeEdge)
    .filter((edge): edge is CanvasEdge => edge !== null);
  return { ...parsed, nodes, edges };
}

/** Serialize as pretty-printed JSON with a trailing newline (Obsidian style). */
export function serializeCanvas(doc: CanvasDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export function emptyCanvasDocument(): CanvasDocument {
  return { nodes: [], edges: [] };
}

/** First meaningful line of a text card, used as its label above the card. */
export function textCardLabel(text: string | undefined): string {
  const line =
    (text ?? '')
      .split(/\r?\n/)
      .map((item) => item.trim())
      .find((item) => item.length > 0) ?? '';
  const cleaned = line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^[-*+]\s+(\[[ xX]\]\s+)?/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/^>\s*/, '')
    .replace(/!\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_m, target: string, alias: string) =>
      alias || target,
    )
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) =>
      alias || target,
    )
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`=]+/g, '')
    .trim();
  return cleaned || 'Untitled';
}
