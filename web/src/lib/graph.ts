export type GraphNodeKind = 'note' | 'tag' | 'attachment' | 'unresolved';

export interface GraphNode {
  id: string;
  label: string;
  kind: GraphNodeKind;
  path?: string;
  tags?: string[];
}

export type GraphLinkKind = 'wikilink' | 'embed' | 'markdown' | 'tag';

export interface GraphLink {
  source: string;
  target: string;
  kind: GraphLinkKind;
}

export interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
}

export interface ColorGroup {
  query: string;
  color: string;
}

export interface GraphSettings {
  'collapse-filter': boolean;
  search: string;
  showTags: boolean;
  showAttachments: boolean;
  hideUnresolved: boolean;
  showOrphans: boolean;
  'collapse-color-groups': boolean;
  colorGroups: ColorGroup[];
  'collapse-display': boolean;
  showArrow: boolean;
  textFadeMultiplier: number;
  nodeSizeMultiplier: number;
  lineSizeMultiplier: number;
  'collapse-forces': boolean;
  centerStrength: number;
  repelStrength: number;
  linkStrength: number;
  linkDistance: number;
  scale: number;
  close: boolean;
}

export const DEFAULT_GROUP_COLOR = '#e8a33d';

export const DEFAULT_GRAPH_SETTINGS: GraphSettings = {
  'collapse-filter': true,
  search: '',
  showTags: false,
  showAttachments: false,
  hideUnresolved: false,
  showOrphans: true,
  'collapse-color-groups': true,
  colorGroups: [],
  'collapse-display': true,
  showArrow: false,
  textFadeMultiplier: 0,
  nodeSizeMultiplier: 1,
  lineSizeMultiplier: 1,
  'collapse-forces': true,
  centerStrength: 0.518713248970312,
  repelStrength: 10,
  linkStrength: 1,
  linkDistance: 250,
  scale: 0.6666666666666666,
  close: true,
};

const NUMBER_FIELDS = [
  'textFadeMultiplier',
  'nodeSizeMultiplier',
  'lineSizeMultiplier',
  'centerStrength',
  'repelStrength',
  'linkStrength',
  'linkDistance',
  'scale',
] as const;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeGraphSettings(
  raw: Partial<GraphSettings> | null | undefined,
): GraphSettings {
  if (!raw) {
    return { ...DEFAULT_GRAPH_SETTINGS, colorGroups: [] };
  }
  const merged: GraphSettings = { ...DEFAULT_GRAPH_SETTINGS, ...raw };
  merged.colorGroups = Array.isArray(raw.colorGroups)
    ? raw.colorGroups.map((group) => ({
        query: typeof group?.query === 'string' ? group.query : '',
        color:
          typeof group?.color === 'string' && group.color.trim()
            ? group.color
            : DEFAULT_GROUP_COLOR,
      }))
    : [];
  for (const field of NUMBER_FIELDS) {
    const value = raw[field];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      merged[field] = DEFAULT_GRAPH_SETTINGS[field];
    }
  }
  if (typeof raw.search !== 'string') merged.search = '';
  return merged;
}

export function matchesSearch(node: GraphNode, search: string): boolean {
  const query = search.trim().toLowerCase();
  if (!query) return true;
  if (node.label.toLowerCase().includes(query)) return true;
  if (node.path?.toLowerCase().includes(query)) return true;
  if (
    node.tags?.some(
      (tag) =>
        tag.toLowerCase().includes(query) || `#${tag}`.toLowerCase().includes(query),
    )
  ) {
    return true;
  }
  return false;
}

/** Normalize a tag written with or without leading `#` for comparison. */
export function normalizeTagName(raw: string): string {
  return raw.trim().replace(/^#+/, '').trim().toLowerCase();
}

/**
 * Does a tag (given without `#`) match a color-group query?
 *
 * Accepted forms:
 * - `tag:#work`, `tag:work` or `#work`: exact tag match (case-insensitive)
 * - `work`: plain tag name, exact tag match (case-insensitive)
 * - `path:...` / `file:...`: never matches a tag query
 *
 * Path and file matching are opt-in via their prefixes so a plain tag group
 * (e.g. `open`) cannot accidentally match notes whose path or title contains
 * that word.
 */
export function tagMatchesGroup(tag: string, query: string): boolean {
  const raw = query.trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  if (lower.startsWith('path:') || lower.startsWith('file:')) return false;
  const name = normalizeTagName(tag);
  if (!name) return false;
  if (lower.startsWith('tag:')) {
    return normalizeTagName(lower.slice(4)) === name;
  }
  if (lower.startsWith('#')) {
    return normalizeTagName(lower) === name;
  }
  return normalizeTagName(lower) === name;
}

/** Color assigned to a tag by the first matching color group, or null. */
export function colorForTag(tag: string, groups: ColorGroup[]): string | null {
  for (const group of groups) {
    if (tagMatchesGroup(tag, group.query)) {
      return group.color;
    }
  }
  return null;
}

export function matchesColorGroup(node: GraphNode, query: string): boolean {
  const raw = query.trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();

  if (lower.startsWith('path:')) {
    const fragment = lower.slice(5).trim();
    return Boolean(fragment && node.path?.toLowerCase().includes(fragment));
  }
  if (lower.startsWith('file:')) {
    const fragment = lower.slice(5).trim();
    return Boolean(fragment && node.label.toLowerCase().includes(fragment));
  }

  // Everything else is a tag query: `tag:#work`, `#work` or a plain tag name
  // like `work`. A plain query must not match file names or paths, otherwise
  // a group for the `#open` tag also colors every note under `open-source/`.
  if (node.kind === 'tag') {
    return tagMatchesGroup(node.label, raw);
  }
  return Boolean(node.tags?.some((item) => tagMatchesGroup(item, raw)));
}

export function colorForNode(node: GraphNode, groups: ColorGroup[]): string | null {
  for (const group of groups) {
    if (matchesColorGroup(node, group.query)) {
      return group.color;
    }
  }
  return null;
}

export interface VisibleGraph {
  nodes: GraphNode[];
  links: GraphLink[];
  neighbors: Map<string, Set<string>>;
}

export type GraphFilterSettings = Pick<
  GraphSettings,
  'search' | 'showTags' | 'showAttachments' | 'hideUnresolved' | 'showOrphans'
>;

export function buildVisibleGraph(
  data: GraphData,
  settings: GraphFilterSettings,
): VisibleGraph {
  const included = new Map<string, GraphNode>();
  for (const node of data.nodes) {
    if (node.kind === 'tag' && !settings.showTags) continue;
    if (node.kind === 'attachment' && !settings.showAttachments) continue;
    if (node.kind === 'unresolved' && settings.hideUnresolved) continue;
    if (!matchesSearch(node, settings.search)) continue;
    included.set(node.id, node);
  }

  let links = data.links.filter(
    (link) =>
      link.source !== link.target &&
      included.has(link.source) &&
      included.has(link.target),
  );

  if (!settings.showOrphans) {
    const degrees = new Map<string, number>();
    for (const link of links) {
      degrees.set(link.source, (degrees.get(link.source) ?? 0) + 1);
      degrees.set(link.target, (degrees.get(link.target) ?? 0) + 1);
    }
    for (const id of [...included.keys()]) {
      if ((degrees.get(id) ?? 0) === 0) included.delete(id);
    }
    links = links.filter(
      (link) => included.has(link.source) && included.has(link.target),
    );
  }

  const neighbors = new Map<string, Set<string>>();
  for (const id of included.keys()) {
    neighbors.set(id, new Set());
  }
  for (const link of links) {
    neighbors.get(link.source)?.add(link.target);
    neighbors.get(link.target)?.add(link.source);
  }

  return { nodes: [...included.values()], links, neighbors };
}

export function nodeBaseRadius(degree: number, sizeMultiplier: number): number {
  const base = 4 + Math.min(8, Math.sqrt(Math.max(0, degree)) * 2.4);
  return base * clamp(sizeMultiplier, 0.05, 10);
}

export function labelOpacity(scale: number, textFadeMultiplier: number): number {
  const multiplier = clamp(textFadeMultiplier, 0, 1);
  if (multiplier <= 0) return 1;
  const zoomFactor = clamp(scale / 1.2, 0, 1);
  return 1 - multiplier * (1 - zoomFactor);
}
