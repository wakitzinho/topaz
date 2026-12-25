import { describe, expect, it } from 'vitest';
import {
  CANVAS_DEFAULT_FONT_SIZE,
  CANVAS_FONT_SIZE_MAX,
  CANVAS_FONT_SIZE_MIN,
  clampFontSize,
  nodeKind,
  parseCanvasContent,
  resolveNodeFontSize,
  serializeCanvas,
  textCardLabel,
} from './types';
import {
  CARD_DEFAULT_SIZES,
  SPAWN_CASCADE_STEP,
  connectNodes,
  deleteNode,
  duplicateNode,
  spawnCard,
  uniqueId,
} from './spawn';
import { resolveCanvasColor } from './colors';

describe('canvas document model', () => {
  const source = JSON.stringify(
    {
      nodes: [
        {
          id: 't1',
          type: 'text',
          x: 100,
          y: 80,
          width: 260,
          height: 120,
          color: '3',
          text: 'hello **world**',
          custom: 'kept',
        },
        {
          id: 'f1',
          type: 'file',
          x: 500,
          y: 80,
          width: 320,
          height: 240,
          color: '#5b82a6',
          file: 'Projects/Plan.md',
          subpath: '#Goals',
        },
        {
          id: 'i1',
          type: 'file',
          x: 500,
          y: 400,
          width: 320,
          height: 200,
          file: 'assets/diagram.png',
        },
        {
          id: 'g1',
          type: 'group',
          x: 0,
          y: 0,
          width: 900,
          height: 700,
          label: 'Group',
          extraNodeField: [1, 2],
        },
      ],
      edges: [
        {
          id: 'e1',
          fromNode: 't1',
          toNode: 'f1',
          fromSide: 'right',
          toSide: 'left',
          color: '3',
          label: 'leads to',
          foreignEdgeField: true,
        },
      ],
      topLevelExtra: { obsidian: true },
    },
    null,
    2,
  );

  it('parses known node kinds and keeps unknown nodes/fields intact', () => {
    const doc = parseCanvasContent(source);
    expect(doc.nodes.map((node) => node.id)).toEqual(['t1', 'f1', 'i1', 'g1']);
    expect(nodeKind(doc.nodes[0])).toBe('text');
    expect(nodeKind(doc.nodes[1])).toBe('note');
    expect(nodeKind(doc.nodes[2])).toBe('image');
    expect(nodeKind(doc.nodes[3])).toBe('placeholder');
    expect(doc.nodes[0].custom).toBe('kept');
    expect(doc.nodes[1].subpath).toBe('#Goals');
    expect(doc.nodes[3].label).toBe('Group');
    expect(doc.nodes[3].extraNodeField).toEqual([1, 2]);
    expect(doc.edges[0].foreignEdgeField).toBe(true);
    expect(doc.topLevelExtra).toEqual({ obsidian: true });
  });

  it('round-trips the document semantically through serialize', () => {
    const doc = parseCanvasContent(source);
    const serialized = serializeCanvas(doc);
    expect(serialized.endsWith('\n')).toBe(true);
    expect(JSON.parse(serialized)).toEqual(JSON.parse(source));
  });

  it('rejects non-object JSON', () => {
    expect(() => parseCanvasContent('[]')).toThrow();
    expect(() => parseCanvasContent('not json')).toThrow();
  });

  it('derives text card labels from the first meaningful line', () => {
    expect(textCardLabel('# The future of open models\n\nBody')).toBe(
      'The future of open models',
    );
    expect(textCardLabel('\n- [ ] Buy milk')).toBe('Buy milk');
    expect(textCardLabel('  plain text')).toBe('plain text');
    expect(textCardLabel('')).toBe('Untitled');
    expect(textCardLabel(undefined)).toBe('Untitled');
    expect(textCardLabel('**Bold** and [[Wiki|alias]]')).toBe('Bold and alias');
  });

  it('resolves per-card font sizes with defaults and clamping', () => {
    const base = parseCanvasContent(
      JSON.stringify({
        nodes: [
          { id: 'a', type: 'text', x: 0, y: 0, width: 10, height: 10, text: '' },
          { id: 'b', type: 'text', x: 0, y: 0, width: 10, height: 10, text: '', fontSize: 22 },
          { id: 'c', type: 'text', x: 0, y: 0, width: 10, height: 10, text: '', fontSize: 999 },
        ],
        edges: [],
      }),
    );
    expect(resolveNodeFontSize(base.nodes[0])).toBe(CANVAS_DEFAULT_FONT_SIZE);
    expect(resolveNodeFontSize(base.nodes[1])).toBe(22);
    expect(resolveNodeFontSize(base.nodes[2])).toBe(CANVAS_FONT_SIZE_MAX);
    expect(clampFontSize(1)).toBe(CANVAS_FONT_SIZE_MIN);
    expect(clampFontSize(999)).toBe(CANVAS_FONT_SIZE_MAX);
    expect(clampFontSize(Number.NaN)).toBe(CANVAS_DEFAULT_FONT_SIZE);
  });
});

describe('canvas spawning helpers', () => {
  const empty = { nodes: [], edges: [] };

  it('cascades new cards when the spot is occupied', () => {
    const first = spawnCard(empty, 'text', { x: 100, y: 100 }, { text: 'one' });
    const second = spawnCard(first.doc, 'text', { x: 100, y: 100 }, { text: 'two' });
    expect(second.node.x).toBe(first.node.x + SPAWN_CASCADE_STEP);
    expect(second.node.y).toBe(first.node.y + SPAWN_CASCADE_STEP);
  });

  it('spawns cards centered on the world position with unique ids', () => {
    const { doc, node } = spawnCard(empty, 'text', { x: 300, y: 200 }, { text: 'hi' });
    expect(node.type).toBe('text');
    expect(node.text).toBe('hi');
    expect(node.x).toBe(300 - CARD_DEFAULT_SIZES.text.width / 2);
    expect(node.y).toBe(200 - CARD_DEFAULT_SIZES.text.height / 2);
    expect(doc.nodes).toHaveLength(1);

    const { doc: doc2, node: noteNode } = spawnCard(doc, 'note', { x: 0, y: 0 }, { file: 'Note.md' });
    expect(noteNode.width).toBe(CARD_DEFAULT_SIZES.note.width);
    expect(noteNode.id).not.toBe(node.id);
    expect(doc2.nodes).toHaveLength(2);

    const { node: imageNode } = spawnCard(doc2, 'image', { x: 0, y: 0 }, { file: 'pic.png' });
    expect(imageNode.width).toBe(CARD_DEFAULT_SIZES.image.width);
  });

  it('never produces colliding ids', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const id = uniqueId(ids);
      expect(ids.has(id)).toBe(false);
      ids.add(id);
    }
  });

  it('connects nodes and rejects degenerate self edges', () => {
    const { doc } = spawnCard(empty, 'text', { x: 0, y: 0 });
    const first = doc.nodes[0];
    const { doc: withSecond, node: second } = spawnCard(doc, 'text', { x: 400, y: 0 });
    const connected = connectNodes(withSecond, first.id, 'right', second.id, 'left');
    expect(connected).not.toBeNull();
    expect(connected?.edge).toMatchObject({
      fromNode: first.id,
      toNode: second.id,
      fromSide: 'right',
      toSide: 'left',
    });
    expect(connectNodes(withSecond, first.id, 'right', first.id, 'right')).toBeNull();
    expect(connectNodes(withSecond, first.id, 'right', first.id, 'left')).not.toBeNull();
  });

  it('deletes a node together with its edges', () => {
    const { doc } = spawnCard(empty, 'text', { x: 0, y: 0 });
    const first = doc.nodes[0];
    const { doc: withSecond, node: second } = spawnCard(doc, 'text', { x: 400, y: 0 });
    const connected = connectNodes(withSecond, first.id, 'right', second.id, 'left');
    const next = deleteNode(connected!.doc, first.id);
    expect(next.nodes.map((node) => node.id)).toEqual([second.id]);
    expect(next.edges).toHaveLength(0);
  });

  it('duplicates a card offset by 24px and copies its edges to other cards', () => {
    const { doc } = spawnCard(empty, 'text', { x: 0, y: 0 });
    const first = doc.nodes[0];
    const { doc: withSecond, node: second } = spawnCard(doc, 'text', { x: 400, y: 0 });
    const connected = connectNodes(withSecond, first.id, 'right', second.id, 'left');
    const result = duplicateNode(connected!.doc, first.id);
    expect(result).not.toBeNull();
    const copy = result!.node;
    expect(copy.id).not.toBe(first.id);
    expect(copy.x).toBe(first.x + 24);
    expect(copy.y).toBe(first.y + 24);
    expect(result!.doc.nodes).toHaveLength(3);
    expect(result!.doc.edges).toHaveLength(2);
    expect(result!.doc.edges[1].fromNode).toBe(copy.id);
    expect(result!.doc.edges[1].toNode).toBe(second.id);
  });

  it('resolves preset keys and hex colors', () => {
    expect(resolveCanvasColor('1')).toBe('#bf5a4e');
    expect(resolveCanvasColor('6')).toBe('#8d76a8');
    expect(resolveCanvasColor('#abcdef')).toBe('#abcdef');
    expect(resolveCanvasColor(undefined)).toBeNull();
    expect(resolveCanvasColor('not-a-color')).toBeNull();
  });
});
