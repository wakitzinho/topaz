import type { CanvasDocument, CanvasEdge, CanvasNode, CanvasNodeKind, CanvasSide } from './types';
import { nodeKind } from './types';
import type { Point, Rect } from './geometry';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

export const CARD_DEFAULT_SIZES: Record<CanvasNodeKind, { width: number; height: number }> = {
  text: { width: 220, height: 110 },
  note: { width: 260, height: 180 },
  image: { width: 240, height: 160 },
  placeholder: { width: 180, height: 80 },
};

/** Offset applied when a new card would land on top of existing cards. */
export const SPAWN_CASCADE_STEP = 24;
const SPAWN_CASCADE_LIMIT = 40;

export const CARD_MIN_SIZES: Record<CanvasNodeKind, { width: number; height: number }> = {
  text: { width: 120, height: 60 },
  note: { width: 220, height: 140 },
  image: { width: 140, height: 100 },
  placeholder: { width: 80, height: 40 },
};

export function defaultSizeFor(kind: CanvasNodeKind): { width: number; height: number } {
  return CARD_DEFAULT_SIZES[kind];
}

export function minSizeFor(kind: CanvasNodeKind): { width: number; height: number } {
  return CARD_MIN_SIZES[kind];
}

export function minSizeForNode(node: CanvasNode): { width: number; height: number } {
  return minSizeFor(nodeKind(node));
}

function randomBase36(length = 8): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (const byte of bytes) out += ALPHABET[byte % 36];
  return out;
}

/** Random 8-char base36 id that does not collide with `existing`. */
export function uniqueId(existing: Iterable<string>): string {
  const used = new Set(existing);
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = randomBase36(8);
    if (!used.has(candidate)) return candidate;
  }
  return randomBase36(12);
}

export function createTextNode(id: string, center: Point, text = ''): CanvasNode {
  const size = CARD_DEFAULT_SIZES.text;
  return {
    id,
    type: 'text',
    x: Math.round(center.x - size.width / 2),
    y: Math.round(center.y - size.height / 2),
    width: size.width,
    height: size.height,
    text,
  };
}

export function createFileNode(id: string, center: Point, file: string): CanvasNode {
  const isNote = /\.md$/i.test(file);
  const size = isNote ? CARD_DEFAULT_SIZES.note : CARD_DEFAULT_SIZES.image;
  return {
    id,
    type: 'file',
    x: Math.round(center.x - size.width / 2),
    y: Math.round(center.y - size.height / 2),
    width: size.width,
    height: size.height,
    file,
  };
}

export type SpawnKind = 'text' | 'note' | 'image';

function intersectionArea(a: Rect, b: Rect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  return width * height;
}

/** True when almost all of `rect` is covered by an existing node. */
function isMostlyCovered(rect: Rect, nodes: CanvasNode[]): boolean {
  const area = Math.max(1, rect.width * rect.height);
  return nodes.some((node) => intersectionArea(rect, node) / area > 0.75);
}

/**
 * Single place that creates cards: unique id, default size and centering on
 * `worldPos`. Payload: text cards take `{ text }`, note/image cards `{ file }`.
 * When the target spot is already occupied the new card cascades by 24px so
 * cards never stack unreachably at the viewport center.
 */
export function spawnCard(
  doc: CanvasDocument,
  kind: SpawnKind,
  worldPos: Point,
  payload: { text?: string; file?: string } = {},
  sizeOverride?: { width: number; height: number },
): { doc: CanvasDocument; node: CanvasNode } {
  const id = uniqueId(doc.nodes.map((node) => node.id));
  const base =
    kind === 'text'
      ? createTextNode(id, worldPos, payload.text ?? '')
      : createFileNode(id, worldPos, payload.file ?? '');
  let node: CanvasNode = sizeOverride
    ? {
        ...base,
        width: Math.max(1, Math.round(sizeOverride.width)),
        height: Math.max(1, Math.round(sizeOverride.height)),
        x: Math.round(worldPos.x - sizeOverride.width / 2),
        y: Math.round(worldPos.y - sizeOverride.height / 2),
      }
    : base;
  for (let attempt = 0; attempt < SPAWN_CASCADE_LIMIT; attempt += 1) {
    if (!isMostlyCovered(node, doc.nodes)) break;
    node = {
      ...node,
      x: node.x + SPAWN_CASCADE_STEP,
      y: node.y + SPAWN_CASCADE_STEP,
    };
  }
  return {
    doc: { ...doc, nodes: [...doc.nodes, node] },
    node,
  };
}

export function deleteNode(doc: CanvasDocument, nodeId: string): CanvasDocument {
  return {
    ...doc,
    nodes: doc.nodes.filter((node) => node.id !== nodeId),
    edges: doc.edges.filter((edge) => edge.fromNode !== nodeId && edge.toNode !== nodeId),
  };
}

export function deleteEdge(doc: CanvasDocument, edgeId: string): CanvasDocument {
  return {
    ...doc,
    edges: doc.edges.filter((edge) => edge.id !== edgeId),
  };
}

export function connectNodes(
  doc: CanvasDocument,
  fromNode: string,
  fromSide: CanvasSide,
  toNode: string,
  toSide: CanvasSide,
): { doc: CanvasDocument; edge: CanvasEdge } | null {
  const source = doc.nodes.find((node) => node.id === fromNode);
  const target = doc.nodes.find((node) => node.id === toNode);
  if (!source || !target) return null;
  if (fromNode === toNode && fromSide === toSide) return null;
  const id = uniqueId(doc.edges.map((edge) => edge.id));
  const edge: CanvasEdge = {
    id,
    fromNode,
    toNode,
    fromSide,
    toSide,
  };
  return {
    doc: { ...doc, edges: [...doc.edges, edge] },
    edge,
  };
}

/**
 * Duplicate a node offset by +24px and copy its edges to other cards,
 * re-pointing them at the duplicate.
 */
export function duplicateNode(
  doc: CanvasDocument,
  nodeId: string,
): { doc: CanvasDocument; node: CanvasNode } | null {
  const source = doc.nodes.find((node) => node.id === nodeId);
  if (!source) return null;
  const id = uniqueId(doc.nodes.map((node) => node.id));
  const node: CanvasNode = { ...source, id, x: source.x + 24, y: source.y + 24 };
  const edgeIds = new Set(doc.edges.map((edge) => edge.id));
  const newEdges: CanvasEdge[] = [];
  for (const edge of doc.edges) {
    if (edge.fromNode === nodeId && edge.toNode !== nodeId) {
      const edgeId = uniqueId(edgeIds);
      edgeIds.add(edgeId);
      newEdges.push({ ...edge, id: edgeId, fromNode: id });
    } else if (edge.toNode === nodeId && edge.fromNode !== nodeId) {
      const edgeId = uniqueId(edgeIds);
      edgeIds.add(edgeId);
      newEdges.push({ ...edge, id: edgeId, toNode: id });
    }
  }
  return {
    doc: {
      ...doc,
      nodes: [...doc.nodes, node],
      edges: [...doc.edges, ...newEdges],
    },
    node,
  };
}
