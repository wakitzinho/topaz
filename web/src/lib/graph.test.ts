import { describe, expect, it } from 'vitest';
import {
  buildVisibleGraph,
  colorForNode,
  colorForTag,
  DEFAULT_GRAPH_SETTINGS,
  labelOpacity,
  matchesColorGroup,
  matchesSearch,
  nodeBaseRadius,
  normalizeGraphSettings,
  tagMatchesGroup,
} from './graph';
import type { GraphData, GraphNode, GraphSettings } from './graph';

const sampleData: GraphData = {
  nodes: [
    { id: 'Alpha.md', label: 'Alpha', kind: 'note', path: 'Alpha.md', tags: ['work'] },
    { id: 'Beta.md', label: 'Beta', kind: 'note', path: 'Beta.md' },
    { id: 'Orphan.md', label: 'Orphan', kind: 'note', path: 'Orphan.md' },
    { id: 'pic.png', label: 'pic.png', kind: 'attachment', path: 'pic.png' },
    { id: 'tag:work', label: '#work', kind: 'tag' },
    { id: 'unresolved:missing', label: 'Missing', kind: 'unresolved' },
  ],
  links: [
    { source: 'Alpha.md', target: 'Beta.md', kind: 'wikilink' },
    { source: 'Beta.md', target: 'Alpha.md', kind: 'markdown' },
    { source: 'Alpha.md', target: 'pic.png', kind: 'embed' },
    { source: 'Alpha.md', target: 'tag:work', kind: 'tag' },
    { source: 'Alpha.md', target: 'unresolved:missing', kind: 'wikilink' },
  ],
};

function withSettings(patch: Partial<GraphSettings>): GraphSettings {
  return { ...DEFAULT_GRAPH_SETTINGS, ...patch };
}

describe('graph settings', () => {
  it('matches the specified default graph.json shape', () => {
    const expected = `{
  "collapse-filter": true,
  "search": "",
  "showTags": false,
  "showAttachments": false,
  "hideUnresolved": false,
  "showOrphans": true,
  "collapse-color-groups": true,
  "colorGroups": [],
  "collapse-display": true,
  "showArrow": false,
  "textFadeMultiplier": 0,
  "nodeSizeMultiplier": 1,
  "lineSizeMultiplier": 1,
  "collapse-forces": true,
  "centerStrength": 0.518713248970312,
  "repelStrength": 10,
  "linkStrength": 1,
  "linkDistance": 250,
  "scale": 0.6666666666666666,
  "close": true
}`;
    expect(JSON.stringify(DEFAULT_GRAPH_SETTINGS, null, 2)).toBe(expected);
  });

  it('normalizes partial or broken settings', () => {
    const normalized = normalizeGraphSettings({
      search: 'hello',
      nodeSizeMultiplier: Number.NaN,
      colorGroups: [{ query: 'tag:#work', color: '' }],
    });
    expect(normalized.search).toBe('hello');
    expect(normalized.nodeSizeMultiplier).toBe(1);
    expect(normalized.centerStrength).toBe(0.518713248970312);
    expect(normalized.colorGroups).toEqual([
      { query: 'tag:#work', color: '#e8a33d' },
    ]);
    expect(normalizeGraphSettings(null)).toEqual(DEFAULT_GRAPH_SETTINGS);
  });
});

describe('graph filters', () => {
  it('hides tags, attachments and unresolved links by default', () => {
    const visible = buildVisibleGraph(sampleData, DEFAULT_GRAPH_SETTINGS);
    expect(visible.nodes.map((node) => node.id)).toEqual([
      'Alpha.md',
      'Beta.md',
      'Orphan.md',
      'unresolved:missing',
    ]);
    expect(visible.links.map((link) => [link.source, link.target])).toEqual([
      ['Alpha.md', 'Beta.md'],
      ['Beta.md', 'Alpha.md'],
      ['Alpha.md', 'unresolved:missing'],
    ]);
    expect([...(visible.neighbors.get('Alpha.md') ?? [])].sort()).toEqual([
      'Beta.md',
      'unresolved:missing',
    ]);
  });

  it('shows tags and attachments when enabled', () => {
    const visible = buildVisibleGraph(
      sampleData,
      withSettings({ showTags: true, showAttachments: true }),
    );
    expect(visible.nodes.some((node) => node.id === 'tag:work')).toBe(true);
    expect(visible.nodes.some((node) => node.id === 'pic.png')).toBe(true);
    expect(visible.links.some((link) => link.target === 'tag:work')).toBe(true);
    expect(visible.links.some((link) => link.target === 'pic.png')).toBe(true);
  });

  it('hides unresolved links and orphans when requested', () => {
    const visible = buildVisibleGraph(
      sampleData,
      withSettings({ hideUnresolved: true, showOrphans: false }),
    );
    expect(visible.nodes.map((node) => node.id)).toEqual(['Alpha.md', 'Beta.md']);
    expect(visible.links).toHaveLength(2);
  });

  it('filters by search across labels, paths and tags', () => {
    expect(matchesSearch(sampleData.nodes[0], 'alph')).toBe(true);
    expect(matchesSearch(sampleData.nodes[0], 'work')).toBe(true);
    expect(matchesSearch(sampleData.nodes[0], 'missing')).toBe(false);
    expect(matchesSearch(sampleData.nodes[4], '#wo')).toBe(true);

    const visible = buildVisibleGraph(
      sampleData,
      withSettings({ search: 'beta' }),
    );
    expect(visible.nodes.map((node) => node.id)).toEqual(['Beta.md']);
    expect(visible.links).toEqual([]);
  });
});

describe('color groups', () => {
  it('matches tag, path, file and plain queries', () => {
    const alpha = sampleData.nodes[0];
    const tag = sampleData.nodes[4];
    expect(matchesColorGroup(alpha, 'tag:#work')).toBe(true);
    expect(matchesColorGroup(alpha, '#work')).toBe(true);
    expect(matchesColorGroup(alpha, 'tag:#play')).toBe(false);
    expect(matchesColorGroup(tag, 'tag:#work')).toBe(true);
    expect(matchesColorGroup(alpha, 'path:alpha')).toBe(true);
    expect(matchesColorGroup(alpha, 'file:alp')).toBe(true);
    // A plain query is a tag name, not a file/path substring.
    expect(matchesColorGroup(alpha, 'alpha')).toBe(false);
    expect(matchesColorGroup(alpha, 'Alpha.md')).toBe(false);
    expect(matchesColorGroup(alpha, 'work')).toBe(true);
    expect(matchesColorGroup(alpha, '#WORK')).toBe(true);
    expect(matchesColorGroup(tag, 'work')).toBe(true);
    expect(matchesColorGroup(alpha, '   ')).toBe(false);
  });

  it('does not color notes whose path or title merely contains a tag query', () => {
    const openWeights: GraphNode = {
      id: 'open-source/The rise of open-weights.md',
      label: 'The rise of open-weights',
      kind: 'note',
      path: 'open-source/The rise of open-weights.md',
      tags: [],
    };
    const tagged: GraphNode = {
      id: 'mistral/france.md',
      label: 'The sudden rise of the french',
      kind: 'note',
      path: 'mistral/france.md',
      tags: ['open'],
    };
    const groups = [{ query: 'open', color: '#813d9c' }];
    expect(matchesColorGroup(openWeights, 'open')).toBe(false);
    expect(colorForNode(openWeights, groups)).toBeNull();
    expect(matchesColorGroup(tagged, 'open')).toBe(true);
    expect(colorForNode(tagged, groups)).toBe('#813d9c');
  });

  it('matches tag pills with plain names and prefixed queries', () => {
    expect(tagMatchesGroup('work', 'work')).toBe(true);
    expect(tagMatchesGroup('work', '#work')).toBe(true);
    expect(tagMatchesGroup('work', 'tag:work')).toBe(true);
    expect(tagMatchesGroup('work', 'tag:#work')).toBe(true);
    expect(tagMatchesGroup('work', 'WORK')).toBe(true);
    expect(tagMatchesGroup('work', 'play')).toBe(false);
    expect(tagMatchesGroup('work', 'path:work')).toBe(false);
    expect(tagMatchesGroup('work', 'file:work')).toBe(false);
    expect(tagMatchesGroup('work', '   ')).toBe(false);

    expect(
      colorForTag('work', [
        { query: 'play', color: '#111111' },
        { query: 'work', color: '#222222' },
        { query: 'tag:#work', color: '#333333' },
      ]),
    ).toBe('#222222');
    expect(colorForTag('work', [{ query: 'tag:#work', color: '#333333' }])).toBe(
      '#333333',
    );
    expect(colorForTag('work', [])).toBeNull();
  });

  it('uses the first matching group color', () => {
    const alpha = sampleData.nodes[0];
    expect(
      colorForNode(alpha, [
        { query: 'tag:#play', color: '#111111' },
        { query: 'tag:#work', color: '#222222' },
        { query: 'path:alpha', color: '#333333' },
      ]),
    ).toBe('#222222');
    expect(colorForNode(alpha, [])).toBeNull();
  });
});

describe('graph visual helpers', () => {
  it('grows node radius with degree and applies the multiplier', () => {
    expect(nodeBaseRadius(0, 1)).toBe(4);
    expect(nodeBaseRadius(4, 1)).toBeGreaterThan(nodeBaseRadius(1, 1));
    expect(nodeBaseRadius(4, 2)).toBe(nodeBaseRadius(4, 1) * 2);
    expect(nodeBaseRadius(4, 0.5)).toBe(nodeBaseRadius(4, 1) * 0.5);
  });

  it('fades labels only with a non-zero text fade multiplier', () => {
    expect(labelOpacity(0.5, 0)).toBe(1);
    expect(labelOpacity(2, 1)).toBe(1);
    expect(labelOpacity(0, 1)).toBe(0);
    expect(labelOpacity(0.6, 1)).toBeGreaterThan(0);
    expect(labelOpacity(0.6, 1)).toBeLessThan(1);
    expect(labelOpacity(0.6, 0.5)).toBeGreaterThan(labelOpacity(0.6, 1));
  });
});
