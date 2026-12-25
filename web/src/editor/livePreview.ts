import {
  EditorState,
  Prec,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, keymap } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { insertNewlineContinueMarkupCommand } from '@codemirror/lang-markdown';
import type { SyntaxNode, Tree } from '@lezer/common';
import { isImagePath } from '../lib/attachments';
import { copyToClipboard } from '../lib/clipboard';

/**
 * Obsidian-style live preview for the markdown editor.
 *
 * Syntax markers are hidden while the cursor is elsewhere and revealed
 * when the cursor (or selection) touches their line, so the document
 * reads as rendered markdown without losing the raw source. Blocks that
 * cannot be expressed as styled source lines (tables, horizontal rules,
 * checkboxes, images, properties) become CodeMirror widgets; clicking
 * one moves the cursor into its source range and reveals the raw text.
 */

export interface LivePreviewOptions {
  /** Resolve an attachment/link target to a URL the editor can load. */
  resolveImageSrc?: (target: string) => string | undefined;
  /** Resolve a `#tag` (without `#`) to its color group color, if any. */
  resolveTagColor?: (tag: string) => string | undefined;
  /**
   * Whether the editor currently has focus. Syntax is only revealed on the
   * cursor line while focused; an unfocused editor renders everything so a
   * freshly opened note never shows raw markup for its first line/table.
   * Defaults to true when building decorations directly.
   */
  focused?: boolean;
}

interface RangeLike {
  from: number;
  to: number;
}

/* ------------------------------------------------------------------ */
/* Small pure helpers                                                  */
/* ------------------------------------------------------------------ */

export function rangesIntersect(aFrom: number, aTo: number, bFrom: number, bTo: number): boolean {
  return aFrom <= bTo && bFrom <= aTo;
}

function intersectsAny(from: number, to: number, ranges: readonly RangeLike[]): boolean {
  return ranges.some((range) => rangesIntersect(from, to, range.from, range.to));
}

function extendOverSpaces(text: string, from: number, to: number): number {
  let end = to;
  while (end < text.length && (text[end] === ' ' || text[end] === '\t')) end += 1;
  void from;
  return end;
}

export type CalloutCategory = 'gold' | 'warning' | 'danger' | 'success' | 'neutral';

export interface CalloutMeta {
  label: string;
  category: CalloutCategory;
  /** CSS custom property value (a design token) for the callout accent. */
  colorVar: string;
}

const CALLOUT_META: Record<string, CalloutMeta> = {
  note: { label: 'Note', category: 'gold', colorVar: 'var(--accent)' },
  abstract: { label: 'Abstract', category: 'gold', colorVar: 'var(--accent)' },
  summary: { label: 'Abstract', category: 'gold', colorVar: 'var(--accent)' },
  tldr: { label: 'Abstract', category: 'gold', colorVar: 'var(--accent)' },
  info: { label: 'Info', category: 'gold', colorVar: 'var(--accent)' },
  todo: { label: 'Todo', category: 'gold', colorVar: 'var(--accent)' },
  tip: { label: 'Tip', category: 'gold', colorVar: 'var(--accent)' },
  hint: { label: 'Tip', category: 'gold', colorVar: 'var(--accent)' },
  important: { label: 'Important', category: 'warning', colorVar: 'var(--accent-active)' },
  success: { label: 'Success', category: 'success', colorVar: 'var(--success)' },
  check: { label: 'Success', category: 'success', colorVar: 'var(--success)' },
  done: { label: 'Success', category: 'success', colorVar: 'var(--success)' },
  question: { label: 'Question', category: 'gold', colorVar: 'var(--accent)' },
  help: { label: 'Question', category: 'gold', colorVar: 'var(--accent)' },
  faq: { label: 'Question', category: 'gold', colorVar: 'var(--accent)' },
  warning: { label: 'Warning', category: 'warning', colorVar: 'var(--accent-active)' },
  caution: { label: 'Warning', category: 'warning', colorVar: 'var(--accent-active)' },
  attention: { label: 'Warning', category: 'warning', colorVar: 'var(--accent-active)' },
  failure: { label: 'Failure', category: 'danger', colorVar: 'var(--danger)' },
  fail: { label: 'Failure', category: 'danger', colorVar: 'var(--danger)' },
  missing: { label: 'Failure', category: 'danger', colorVar: 'var(--danger)' },
  danger: { label: 'Danger', category: 'danger', colorVar: 'var(--danger)' },
  error: { label: 'Danger', category: 'danger', colorVar: 'var(--danger)' },
  bug: { label: 'Bug', category: 'danger', colorVar: 'var(--danger)' },
  example: { label: 'Example', category: 'gold', colorVar: 'var(--accent)' },
  quote: { label: 'Quote', category: 'neutral', colorVar: 'var(--border-strong)' },
  cite: { label: 'Quote', category: 'neutral', colorVar: 'var(--border-strong)' },
};

export function calloutMeta(type: string): CalloutMeta {
  const known = CALLOUT_META[type.toLowerCase()];
  if (known) return known;
  const label = type.replace(/[-_]+/g, ' ').trim();
  return {
    label: label.length > 0 ? label[0].toUpperCase() + label.slice(1) : 'Note',
    category: 'gold',
    colorVar: 'var(--accent)',
  };
}

export interface FrontmatterEntry {
  key: string;
  value: string;
  /** Offset of the entry's line in the document. */
  from: number;
}

export interface FrontmatterRange extends RangeLike {
  entries: FrontmatterEntry[];
}

/** Find a `--- … ---` YAML frontmatter block at the very start of the doc. */
export function parseFrontmatter(text: string): FrontmatterRange | null {
  if (!text.startsWith('---')) return null;
  const firstNl = text.indexOf('\n');
  if (firstNl === -1) return null;
  if (text.slice(0, firstNl).trim() !== '---') return null;

  const entries: FrontmatterEntry[] = [];
  let lineStart = firstNl + 1;
  let lines = 0;
  while (lineStart <= text.length && lines < 200) {
    const nl = text.indexOf('\n', lineStart);
    const lineEnd = nl === -1 ? text.length : nl;
    const line = text.slice(lineStart, lineEnd).replace(/\r$/, '');
    const trimmed = line.trim();
    if (trimmed === '---' || trimmed === '...') {
      return { from: 0, to: lineEnd, entries };
    }
    const match = /^([^:\s][^:]*):\s?(.*)$/.exec(line);
    if (match && !trimmed.startsWith('#')) {
      const value = match[2].trim().replace(/^["']|["']$/g, '');
      entries.push({ key: match[1].trim(), value, from: lineStart });
    }
    if (nl === -1) break;
    lineStart = nl + 1;
    lines += 1;
  }
  return null;
}

/**
 * Resolve an attachment target from a note to the API URL that serves it.
 * Absolute URLs pass through; `/`-prefixed targets are vault-relative;
 * everything else is relative to the note's folder. `..` segments are
 * clamped so the result can never escape the vault root.
 */
export function resolveAttachmentSrc(vault: string, notePath: string, target: string): string {
  if (/^(https?:|data:|blob:)/i.test(target)) return target;
  const hashAt = target.indexOf('#');
  const suffix = hashAt === -1 ? '' : target.slice(hashAt);
  const clean = (hashAt === -1 ? target : target.slice(0, hashAt)).split('?')[0];

  const decode = (segment: string): string => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  };

  const segments: string[] = [];
  if (!clean.startsWith('/')) {
    const slash = notePath.lastIndexOf('/');
    if (slash !== -1) {
      for (const part of notePath.slice(0, slash).split('/')) {
        if (part && part !== '.') segments.push(decode(part));
      }
    }
  }
  for (const part of clean.split('/')) {
    const decoded = decode(part);
    if (decoded === '' || decoded === '.') continue;
    if (decoded === '..') {
      segments.pop();
      continue;
    }
    segments.push(decoded);
  }
  const encodedPath = segments.map(encodeURIComponent).join('/');
  return `/api/vaults/${encodeURIComponent(vault)}/attachments/${encodedPath}${suffix}`;
}

export function isImageTarget(target: string): boolean {
  return isImagePath(target);
}

/**
 * Extract a safe URL from a raw HTML anchor's href. Obsidian notes sometimes
 * contain a Markdown link pasted inside the attribute, e.g.
 * `<a href="[Title](https://example.com)">text</a>`.
 */
function anchorHref(raw: string): string | null {
  let value = raw.trim();
  const markdownLink = /^\[[^\]]*\]\((.*)\)$/.exec(value);
  if (markdownLink) value = markdownLink[1].trim();
  const titleMatch = /^(.*?)\s+["'][^"']*["']$/.exec(value);
  if (titleMatch) value = titleMatch[1].trim();
  if (value.startsWith('<') && value.endsWith('>')) value = value.slice(1, -1).trim();
  if (!value) return null;
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(value);
  if (scheme && !/^(https?|mailto)$/i.test(scheme[1])) return null;
  return value;
}

export function tableAlignments(delimiterRow: string): Array<'left' | 'center' | 'right'> {
  return delimiterRow
    .split('|')
    .map((cell) => cell.trim())
    .filter((cell, index, cells) => !(index === 0 && cell === '') && !(index === cells.length - 1 && cell === ''))
    .map((cell) => {
      if (/^:?-{3,}:?$/.test(cell) || /^:?-+:?$/.test(cell)) {
        if (cell.startsWith(':') && cell.endsWith(':')) return 'center' as const;
        if (cell.endsWith(':')) return 'right' as const;
      }
      return 'left' as const;
    });
}

/* ------------------------------------------------------------------ */
/* Widgets                                                             */
/* ------------------------------------------------------------------ */

function revealRange(view: EditorView, from: number, to = from): void {
  const clampedFrom = Math.max(0, Math.min(from, view.state.doc.length));
  const clampedTo = Math.max(clampedFrom, Math.min(to, view.state.doc.length));
  view.dispatch({ selection: { anchor: clampedFrom, head: clampedTo } });
  view.focus();
}

class BulletWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly kind: 'bullet' | 'number',
  ) {
    super();
  }
  override eq(other: WidgetType): boolean {
    return other instanceof BulletWidget && other.text === this.text && other.kind === this.kind;
  }
  override toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = this.kind === 'bullet' ? 'cm-list-bullet' : 'cm-list-number';
    span.textContent = this.text;
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    /** Offset of the character inside `[ ]`. */
    readonly innerFrom: number,
  ) {
    super();
  }
  override eq(other: WidgetType): boolean {
    return (
      other instanceof CheckboxWidget && other.checked === this.checked && other.innerFrom === this.innerFrom
    );
  }
  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'cm-task-checkbox';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.checked;
    input.tabIndex = -1;
    input.setAttribute('aria-label', this.checked ? 'mark task not done' : 'mark task done');
    input.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const next = !this.checked;
      view.dispatch({
        changes: { from: this.innerFrom, to: this.innerFrom + 1, insert: next ? 'x' : ' ' },
      });
      view.focus();
    });
    wrap.appendChild(input);
    return wrap;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

class HorizontalRuleWidget extends WidgetType {
  override eq(other: WidgetType): boolean {
    return other instanceof HorizontalRuleWidget;
  }
  override toDOM(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'cm-hr-widget';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
}

class CalloutLabelWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly category: CalloutCategory,
    readonly from: number,
  ) {
    super();
  }
  override eq(other: WidgetType): boolean {
    return (
      other instanceof CalloutLabelWidget && other.label === this.label && other.category === this.category
    );
  }
  override toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('span');
    el.className = `cm-callout-label cm-callout-${this.category}`;
    el.textContent = this.label;
    el.title = 'click to edit callout';
    el.addEventListener('mousedown', (event) => {
      event.preventDefault();
      revealRange(view, this.from);
    });
    return el;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly width: number | undefined,
    readonly from: number,
  ) {
    super();
  }
  override eq(other: WidgetType): boolean {
    return (
      other instanceof ImageWidget &&
      other.src === this.src &&
      other.alt === this.alt &&
      other.width === this.width
    );
  }
  override toDOM(view: EditorView): HTMLElement {
    const img = document.createElement('img');
    img.className = 'cm-image-widget';
    img.src = this.src;
    img.alt = this.alt;
    img.draggable = false;
    img.loading = 'lazy';
    if (this.width) img.style.maxWidth = `${this.width}px`;
    img.title = `${this.alt} — click to zoom, double-click to edit`;
    img.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      img.classList.toggle('is-expanded');
    });
    img.addEventListener('dblclick', (event) => {
      event.preventDefault();
      revealRange(view, this.from);
    });
    img.addEventListener('error', () => {
      img.classList.add('is-broken');
    });
    return img;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

interface TableCellData {
  from: number;
  to: number;
  node: SyntaxNode;
}

interface TableRowData {
  header: boolean;
  cells: TableCellData[];
}

class TableWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly docText: string,
    readonly rows: TableRowData[],
    readonly alignments: Array<'left' | 'center' | 'right'>,
  ) {
    super();
  }
  override eq(other: WidgetType): boolean {
    return other instanceof TableWidget && other.source === this.source;
  }
  override get estimatedHeight(): number {
    return this.rows.length * 36;
  }
  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-table-widget';
    const table = document.createElement('table');

    const renderRow = (row: TableRowData): HTMLTableRowElement => {
      const tr = document.createElement('tr');
      row.cells.forEach((cell, index) => {
        const td = document.createElement(row.header ? 'th' : 'td');
        const align = this.alignments[index] ?? 'left';
        if (align !== 'left') td.style.textAlign = align;
        td.dataset.from = String(cell.from);
        td.dataset.to = String(cell.to);
        renderInline(td, cell.node, this.docText);
        tr.appendChild(td);
      });
      return tr;
    };

    const headerRow = this.rows.find((row) => row.header);
    const bodyRows = this.rows.filter((row) => !row.header);
    if (headerRow) {
      const thead = document.createElement('thead');
      thead.appendChild(renderRow(headerRow));
      table.appendChild(thead);
    }
    if (bodyRows.length > 0) {
      const tbody = document.createElement('tbody');
      for (const row of bodyRows) tbody.appendChild(renderRow(row));
      table.appendChild(tbody);
    }
    wrap.appendChild(table);
    wrap.title = 'click a cell to edit the table source';
    wrap.addEventListener('mousedown', (event) => {
      const cellEl = (event.target as HTMLElement).closest<HTMLElement>('[data-from]');
      if (!cellEl) return;
      event.preventDefault();
      const from = Number(cellEl.dataset.from ?? 0);
      const to = Number(cellEl.dataset.to ?? from);
      revealRange(view, from, to);
    });
    return wrap;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

function codeCopyIcon(copied: boolean): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = copied
    ? '<polyline points="20 6 9 17 4 12"></polyline>'
    : '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"></rect><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path>';
  return svg;
}

class CodeBlockWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly code: string,
    readonly lang: string,
    readonly from: number,
  ) {
    super();
  }
  override eq(other: WidgetType): boolean {
    return (
      other instanceof CodeBlockWidget &&
      other.source === this.source &&
      other.lang === this.lang
    );
  }
  override get estimatedHeight(): number {
    return Math.max(1, this.code.split('\n').length) * 20 + 64;
  }
  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-code-block';

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'cm-code-block-copy';
    copy.setAttribute('aria-label', 'copy code');
    copy.title = 'copy code';
    copy.appendChild(codeCopyIcon(false));
    copy.addEventListener('mousedown', (event) => event.preventDefault());
    copy.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void copyToClipboard(this.code).then((ok) => {
        if (!ok) return;
        copy.replaceChildren(codeCopyIcon(true));
        copy.classList.add('is-copied');
        copy.setAttribute('aria-label', 'code copied');
        copy.title = 'copied';
        window.setTimeout(() => {
          if (!copy.isConnected) return;
          copy.replaceChildren(codeCopyIcon(false));
          copy.classList.remove('is-copied');
          copy.setAttribute('aria-label', 'copy code');
          copy.title = 'copy code';
        }, 1400);
      });
    });

    const pre = document.createElement('pre');
    pre.className = 'cm-code-block-pre';
    const code = document.createElement('code');
    code.textContent = this.code;
    pre.appendChild(code);
    wrap.append(pre, copy);
    wrap.title = 'click to edit';
    wrap.addEventListener('mousedown', (event) => {
      if ((event.target as HTMLElement).closest('.cm-code-block-copy')) return;
      event.preventDefault();
      revealRange(view, this.from);
    });
    return wrap;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

class FrontmatterWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly entries: FrontmatterEntry[],
  ) {
    super();
  }
  override eq(other: WidgetType): boolean {
    return other instanceof FrontmatterWidget && other.source === this.source;
  }
  override get estimatedHeight(): number {
    return Math.max(1, this.entries.length) * 26 + 16;
  }
  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-properties';
    if (this.entries.length === 0) {
      const row = document.createElement('div');
      row.className = 'cm-prop-empty';
      row.textContent = 'no properties';
      wrap.appendChild(row);
    }
    for (const entry of this.entries) {
      const row = document.createElement('div');
      row.className = 'cm-prop-row';
      row.dataset.from = String(entry.from);
      const key = document.createElement('span');
      key.className = 'cm-prop-key';
      key.textContent = entry.key;
      const value = document.createElement('span');
      value.className = 'cm-prop-value';
      value.textContent = entry.value;
      row.append(key, value);
      wrap.appendChild(row);
    }
    wrap.title = 'click a property to edit the source';
    wrap.addEventListener('mousedown', (event) => {
      const rowEl = (event.target as HTMLElement).closest<HTMLElement>('[data-from]');
      if (!rowEl) return;
      event.preventDefault();
      revealRange(view, Number(rowEl.dataset.from ?? 0));
    });
    return wrap;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

/* Inline rendering used inside table cells. */
function cleanPlainSegment(segment: string): string {
  return segment
    .replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_m, target: string, alias?: string) => alias ?? target)
    .replace(/==([^=]+)==/g, '$1');
}

function appendPlain(parent: HTMLElement, segment: string): void {
  if (segment.length === 0) return;
  parent.appendChild(document.createTextNode(cleanPlainSegment(segment)));
}

function renderInlineChildren(
  parent: HTMLElement,
  node: SyntaxNode,
  text: string,
  skipUrlParts: boolean,
): void {
  let pos = node.from;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.from > pos) appendPlain(parent, text.slice(pos, child.from));
    appendInlineNode(parent, child, text, skipUrlParts);
    pos = Math.max(pos, child.to);
  }
  if (node.to > pos) appendPlain(parent, text.slice(pos, node.to));
}

function appendInlineNode(
  parent: HTMLElement,
  node: SyntaxNode,
  text: string,
  skipUrlParts: boolean,
): void {
  switch (node.type.name) {
    case 'EmphasisMark':
    case 'CodeMark':
    case 'LinkMark':
    case 'StrikethroughMark':
    case 'SubscriptMark':
    case 'SuperscriptMark':
      return;
    case 'StrongEmphasis': {
      const el = document.createElement('strong');
      renderInlineChildren(el, node, text, skipUrlParts);
      parent.appendChild(el);
      return;
    }
    case 'Emphasis': {
      const el = document.createElement('em');
      renderInlineChildren(el, node, text, skipUrlParts);
      parent.appendChild(el);
      return;
    }
    case 'Strikethrough': {
      const el = document.createElement('s');
      renderInlineChildren(el, node, text, skipUrlParts);
      parent.appendChild(el);
      return;
    }
    case 'InlineCode': {
      const el = document.createElement('code');
      el.className = 'cm-inline-code';
      renderInlineChildren(el, node, text, skipUrlParts);
      parent.appendChild(el);
      return;
    }
    case 'Link':
    case 'Image': {
      const el = document.createElement('span');
      el.className = 'cm-link';
      renderInlineChildren(el, node, text, true);
      parent.appendChild(el);
      return;
    }
    case 'URL':
      if (skipUrlParts) return;
      appendPlain(parent, text.slice(node.from, node.to));
      return;
    case 'LinkTitle':
      return;
    case 'Escape':
      appendPlain(parent, text.slice(node.from + 1, node.to));
      return;
    case 'HardBreak':
      appendPlain(parent, ' ');
      return;
    default:
      renderInlineChildren(parent, node, text, skipUrlParts);
  }
}

function renderInline(cell: HTMLElement, node: SyntaxNode, docText: string): void {
  renderInlineChildren(cell, node, docText, false);
}

/* ------------------------------------------------------------------ */
/* Decoration builder                                                  */
/* ------------------------------------------------------------------ */

interface DecoEntry {
  from: number;
  to: number;
  deco: Decoration;
  seq: number;
}

interface ListMarkInfo {
  from: number;
  to: number;
  text: string;
  kind: 'bullet' | 'number';
}

interface HeadingInfo {
  level: number;
  from: number;
  to: number;
  marks: RangeLike[];
  setext: boolean;
}

interface FenceInfo {
  from: number;
  to: number;
  marks: RangeLike[];
  info: RangeLike | null;
}

interface LinkInfo {
  kind: 'link' | 'image';
  from: number;
  to: number;
  node: SyntaxNode;
}

interface CalloutHeaderInfo {
  line: number;
  type: string;
  meta: CalloutMeta;
  bracketFrom: number;
  bracketTo: number;
  titleFrom: number;
  titleTo: number;
}

const HEADING_RE = /^(?:ATX|Setext)Heading([1-6])$/;
const HIDDEN_MARK_TYPES = new Set(['EmphasisMark', 'StrikethroughMark']);

export function buildLivePreviewDecorations(
  state: EditorState,
  tree: Tree = syntaxTree(state),
  options: LivePreviewOptions = {},
): RangeSet<Decoration> {
  const doc = state.doc;
  const text = doc.toString();
  const entries: DecoEntry[] = [];
  let seq = 0;

  const add = (from: number, to: number, deco: Decoration): void => {
    if (from > to || from < 0 || to > doc.length) return;
    entries.push({ from, to, deco, seq: seq++ });
  };
  const hide = (from: number, to: number): void => add(from, to, Decoration.replace({}));
  const mark = (from: number, to: number, className: string, attributes?: Record<string, string>): void =>
    add(from, to, Decoration.mark({ class: className, ...(attributes ? { attributes } : {}) }));
  const lineDeco = (lineNumber: number, className: string, style?: string): void => {
    const line = doc.line(lineNumber);
    add(
      line.from,
      line.from,
      Decoration.line({
        attributes: { class: className, ...(style ? { style } : {}) },
      }),
    );
  };
  const linesBetween = (from: number, to: number): number[] => {
    const first = doc.lineAt(Math.min(from, doc.length)).number;
    const lastPos = Math.max(from, Math.min(to - 1, doc.length));
    const last = doc.lineAt(lastPos).number;
    const out: number[] = [];
    for (let n = first; n <= last; n += 1) out.push(n);
    return out;
  };

  /* Active (source-visible) lines: any line touched by a selection range,
     but only while the editor is actually focused. On open (or after clicking
     away) the whole document renders as markdown instead of showing source
     for whichever line happens to hold the default cursor. */
  const focused = options.focused ?? true;
  const activeLines = new Set<number>();
  if (focused) {
    for (const range of state.selection.ranges) {
      const first = doc.lineAt(range.from).number;
      const last = doc.lineAt(range.to).number;
      for (let n = first; n <= last; n += 1) activeLines.add(n);
    }
  }
  const lineActive = (pos: number): boolean => activeLines.has(doc.lineAt(pos).number);
  const blockActive = (from: number, to: number): boolean =>
    focused &&
    state.selection.ranges.some((range) => rangesIntersect(from, to, range.from, range.to));

  const frontmatter = parseFrontmatter(text);
  const frontmatterActive = frontmatter ? blockActive(frontmatter.from, frontmatter.to) : false;

  /* Collections gathered during the tree walk. */
  const headings: HeadingInfo[] = [];
  const hiddenMarks: RangeLike[] = [];
  const inlineCodeTexts: RangeLike[] = [];
  const inlineCodeMarks: RangeLike[] = [];
  const fences: FenceInfo[] = [];
  const codeBlocks: RangeLike[] = [];
  const codeRanges: RangeLike[] = [];
  const listMarks: ListMarkInfo[] = [];
  const taskMarkers: Array<{ from: number; to: number; checked: boolean }> = [];
  const blockquoteNodes: Array<{ from: number; to: number }> = [];
  const quoteMarks: RangeLike[] = [];
  const tableNodes: Array<{ from: number; to: number; node: SyntaxNode }> = [];
  const horizontalRules: RangeLike[] = [];
  const links: LinkInfo[] = [];
  const bareUrls: RangeLike[] = [];
  const htmlTags: RangeLike[] = [];

  const listStack: Array<{ ordered: boolean; next: number | null }> = [];
  const ancestorNames: string[] = [];
  const suppressStack: boolean[] = [];
  let suppressed = false;

  tree.iterate({
    enter(node) {
      suppressStack.push(suppressed);
      const name = node.type.name;
      ancestorNames.push(name);

      if (!suppressed && frontmatter && node.from >= frontmatter.from && node.to <= frontmatter.to && name !== 'Document') {
        suppressed = true;
      }
      if (suppressed) return;

      if (name === 'BulletList') listStack.push({ ordered: false, next: null });
      else if (name === 'OrderedList') listStack.push({ ordered: true, next: null });

      const headingMatch = HEADING_RE.exec(name);
      if (headingMatch) {
        const marks: RangeLike[] = [];
        for (let child = node.node.firstChild; child; child = child.nextSibling) {
          if (child.type.name === 'HeaderMark') marks.push({ from: child.from, to: child.to });
        }
        headings.push({
          level: Number(headingMatch[1]),
          from: node.from,
          to: node.to,
          marks,
          setext: name.startsWith('Setext'),
        });
      } else if (HIDDEN_MARK_TYPES.has(name)) {
        hiddenMarks.push({ from: node.from, to: node.to });
      } else if (name === 'InlineCode') {
        codeRanges.push({ from: node.from, to: node.to });
        for (let child = node.node.firstChild; child; child = child.nextSibling) {
          if (child.type.name === 'CodeMark') inlineCodeMarks.push({ from: child.from, to: child.to });
          else if (child.type.name === 'CodeText') inlineCodeTexts.push({ from: child.from, to: child.to });
        }
      } else if (name === 'FencedCode') {
        codeRanges.push({ from: node.from, to: node.to });
        const fence: FenceInfo = { from: node.from, to: node.to, marks: [], info: null };
        for (let child = node.node.firstChild; child; child = child.nextSibling) {
          if (child.type.name === 'CodeMark') fence.marks.push({ from: child.from, to: child.to });
          else if (child.type.name === 'CodeInfo') fence.info = { from: child.from, to: child.to };
        }
        fences.push(fence);
        suppressed = true;
      } else if (name === 'CodeBlock') {
        codeRanges.push({ from: node.from, to: node.to });
        codeBlocks.push({ from: node.from, to: node.to });
        suppressed = true;
      } else if (name === 'HTMLBlock') {
        codeRanges.push({ from: node.from, to: node.to });
        suppressed = true;
      } else if (name === 'ListMark') {
        const top = listStack[listStack.length - 1];
        const raw = text.slice(node.from, node.to);
        if (top?.ordered) {
          const parsed = Number.parseInt(raw, 10);
          if (top.next === null) top.next = Number.isNaN(parsed) ? 1 : parsed;
          const current = top.next;
          top.next += 1;
          listMarks.push({ from: node.from, to: node.to, text: `${current}.`, kind: 'number' });
        } else {
          const depth = Math.max(0, listStack.length - 1);
          listMarks.push({
            from: node.from,
            to: node.to,
            text: depth % 2 === 1 ? '◦' : '•',
            kind: 'bullet',
          });
        }
      } else if (name === 'TaskMarker') {
        const raw = text.slice(node.from, node.to);
        taskMarkers.push({
          from: node.from,
          to: node.to,
          checked: /\[x\]/i.test(raw),
        });
      } else if (name === 'Blockquote') {
        blockquoteNodes.push({ from: node.from, to: node.to });
      } else if (name === 'QuoteMark') {
        quoteMarks.push({ from: node.from, to: node.to });
      } else if (name === 'Table') {
        tableNodes.push({ from: node.from, to: node.to, node: node.node });
        if (!blockActive(node.from, node.to)) suppressed = true;
      } else if (name === 'HorizontalRule') {
        horizontalRules.push({ from: node.from, to: node.to });
      } else if (name === 'HTMLTag') {
        htmlTags.push({ from: node.from, to: node.to });
      } else if (name === 'Link' || name === 'Image') {
        links.push({ kind: name === 'Link' ? 'link' : 'image', from: node.from, to: node.to, node: node.node });
      } else if (name === 'Autolink') {
        links.push({ kind: 'link', from: node.from, to: node.to, node: node.node });
      } else if (name === 'URL') {
        if (!ancestorNames.includes('Link') && !ancestorNames.includes('Image')) {
          bareUrls.push({ from: node.from, to: node.to });
        }
      }
    },
    leave(node) {
      const name = node.type.name;
      ancestorNames.pop();
      if (name === 'BulletList' || name === 'OrderedList') listStack.pop();
      suppressed = suppressStack.pop() ?? false;
    },
  });

  /* Frontmatter: widget while inactive, muted source lines while active. */
  const frontmatterRange: RangeLike | null = frontmatter ? { from: frontmatter.from, to: frontmatter.to } : null;
  if (frontmatter) {
    if (frontmatterActive) {
      for (const lineNo of linesBetween(frontmatter.from, frontmatter.to)) {
        lineDeco(lineNo, 'cm-frontmatter-line');
      }
    } else {
      add(
        frontmatter.from,
        frontmatter.to,
        Decoration.replace({
          block: true,
          widget: new FrontmatterWidget(text.slice(frontmatter.from, frontmatter.to), frontmatter.entries),
        }),
      );
    }
  }

  /* Headings */
  for (const heading of headings) {
    const headingLines = linesBetween(heading.from, heading.to);
    if (!heading.setext) {
      lineDeco(headingLines[0], `cm-heading cm-heading${heading.level}`);
    } else {
      lineDeco(headingLines[0], `cm-heading cm-heading${heading.level}`);
    }
    for (const headerMark of heading.marks) {
      const markLine = doc.lineAt(headerMark.from).number;
      if (heading.setext && doc.line(markLine).from === headerMark.from && markLine !== headingLines[0]) {
        // Setext underline (`===` / `---`) on its own line.
        if (!lineActive(headerMark.from)) {
          hide(doc.line(markLine).from, doc.line(markLine).to);
          lineDeco(markLine, 'cm-hidden-line');
        }
      } else if (!lineActive(headerMark.from)) {
        hide(headerMark.from, extendOverSpaces(text, headerMark.from, headerMark.to));
      }
    }
  }

  /* Inline emphasis / strikethrough markers */
  for (const hiddenMark of hiddenMarks) {
    if (!lineActive(hiddenMark.from)) hide(hiddenMark.from, hiddenMark.to);
  }

  /* Inline code */
  for (const codeText of inlineCodeTexts) mark(codeText.from, codeText.to, 'cm-inline-code');
  for (const codeMark of inlineCodeMarks) {
    if (!lineActive(codeMark.from)) hide(codeMark.from, codeMark.to);
  }

  /* Fenced and indented code blocks */
  for (const fence of fences) {
    const active = blockActive(fence.from, fence.to);
    if (!active) {
      const firstLine = doc.lineAt(fence.from);
      const lastLine = doc.lineAt(Math.max(fence.from, fence.to - 1));
      const closingMark = fence.marks.length > 1 ? fence.marks[fence.marks.length - 1] : null;
      const lastContentLine = closingMark
        ? doc.lineAt(closingMark.from).number - 1
        : lastLine.number;
      const codeLines: string[] = [];
      for (let n = firstLine.number + 1; n <= lastContentLine; n += 1) {
        codeLines.push(doc.line(n).text);
      }
      const lang = fence.info ? text.slice(fence.info.from, fence.info.to).trim() : '';
      add(
        firstLine.from,
        lastLine.to,
        Decoration.replace({
          block: true,
          widget: new CodeBlockWidget(
            text.slice(firstLine.from, lastLine.to),
            codeLines.join('\n'),
            lang,
            fence.from,
          ),
        }),
      );
      continue;
    }
    const fenceLines = linesBetween(fence.from, fence.to);
    fenceLines.forEach((lineNo, index) => {
      const classes = ['cm-code-line'];
      if (index === 0) classes.push('cm-code-line-first');
      if (index === fenceLines.length - 1) classes.push('cm-code-line-last');
      lineDeco(lineNo, classes.join(' '));
    });
    if (fence.info) mark(fence.info.from, fence.info.to, 'cm-code-info');
  }
  for (const block of codeBlocks) {
    const blockLines = linesBetween(block.from, block.to);
    blockLines.forEach((lineNo, index) => {
      const classes = ['cm-code-line'];
      if (index === 0) classes.push('cm-code-line-first');
      if (index === blockLines.length - 1) classes.push('cm-code-line-last');
      lineDeco(lineNo, classes.join(' '));
    });
  }

  /* Lists */
  for (const listMark of listMarks) {
    lineDeco(doc.lineAt(listMark.from).number, 'cm-list-line');
    if (!lineActive(listMark.from)) {
      add(
        listMark.from,
        listMark.to,
        Decoration.replace({ widget: new BulletWidget(listMark.text, listMark.kind) }),
      );
    }
  }

  /* Task checkboxes stay clickable even on the active line. */
  for (const task of taskMarkers) {
    add(
      task.from,
      task.to,
      Decoration.replace({ widget: new CheckboxWidget(task.checked, task.from + 1) }),
    );
  }

  /* Horizontal rules */
  for (const rule of horizontalRules) {
    const line = doc.lineAt(rule.from);
    if (lineActive(rule.from)) {
      lineDeco(line.number, 'cm-hr-source');
    } else {
      add(line.from, line.to, Decoration.replace({ block: true, widget: new HorizontalRuleWidget() }));
    }
  }

  /* Blockquotes and callouts */
  const calloutHeaders = new Map<number, CalloutHeaderInfo>();
  const quoteLineStyles = new Map<number, { className: string; style?: string }>();
  const CALLOUT_RE = /^ {0,3}>\s*\[!([A-Za-z][A-Za-z-]*)\]([+-]?)(.*)$/;
  for (const blockquote of blockquoteNodes) {
    let current: CalloutMeta | null = null;
    let currentHeaderLine = -1;
    for (const lineNo of linesBetween(blockquote.from, blockquote.to)) {
      const line = doc.line(lineNo);
      const match = CALLOUT_RE.exec(line.text);
      if (match) {
        const meta = calloutMeta(match[1]);
        const bracketStart = line.text.indexOf('[');
        const bracketEnd = line.text.indexOf(']', bracketStart) + 1 + (match[2] ? 1 : 0);
        let titleFrom = line.from + bracketEnd;
        while (titleFrom < line.to && (text[titleFrom] === ' ' || text[titleFrom] === '\t')) titleFrom += 1;
        calloutHeaders.set(lineNo, {
          line: lineNo,
          type: match[1],
          meta,
          bracketFrom: line.from + bracketStart,
          bracketTo: line.from + bracketEnd,
          titleFrom,
          titleTo: line.to,
        });
        current = meta;
        currentHeaderLine = lineNo;
      }
      if (current) {
        const style = `--callout-color: ${current.colorVar}`;
        quoteLineStyles.set(lineNo, {
          className:
            lineNo === currentHeaderLine
              ? `cm-callout cm-callout-${current.category}`
              : `cm-callout-body cm-callout-${current.category}`,
          style,
        });
      } else if (!quoteLineStyles.has(lineNo)) {
        quoteLineStyles.set(lineNo, { className: 'cm-blockquote' });
      }
    }
  }
  for (const [lineNo, style] of quoteLineStyles) lineDeco(lineNo, style.className, style.style);
  for (const quoteMark of quoteMarks) {
    if (!lineActive(quoteMark.from)) {
      hide(quoteMark.from, extendOverSpaces(text, quoteMark.from, quoteMark.to));
    }
  }
  const calloutBracketRanges: RangeLike[] = [];
  for (const header of calloutHeaders.values()) {
    calloutBracketRanges.push({ from: header.bracketFrom, to: header.bracketTo });
    if (header.titleTo > header.titleFrom) mark(header.titleFrom, header.titleTo, 'cm-callout-title');
    if (!lineActive(header.bracketFrom)) {
      add(
        header.bracketFrom,
        header.bracketTo,
        Decoration.replace({
          widget: new CalloutLabelWidget(header.meta.label, header.meta.category, header.bracketFrom),
        }),
      );
    }
  }

  /* Tables */
  const tableRanges: RangeLike[] = tableNodes.map((table) => ({ from: table.from, to: table.to }));
  for (const table of tableNodes) {
    if (blockActive(table.from, table.to)) {
      for (const lineNo of linesBetween(table.from, table.to)) lineDeco(lineNo, 'cm-table-source-line');
      continue;
    }
    const rows: TableRowData[] = [];
    let alignments: Array<'left' | 'center' | 'right'> = [];
    for (let child = table.node.firstChild; child; child = child.nextSibling) {
      if (child.type.name === 'TableDelimiter') {
        alignments = tableAlignments(text.slice(child.from, child.to));
      } else if (child.type.name === 'TableHeader' || child.type.name === 'TableRow') {
        const cells: TableCellData[] = [];
        for (let cell = child.firstChild; cell; cell = cell.nextSibling) {
          if (cell.type.name === 'TableCell') cells.push({ from: cell.from, to: cell.to, node: cell });
          else if (cell.type.name === 'TableDelimiter' && alignments.length === 0) {
            // Header delimiters are column separators, not the alignment row.
          }
        }
        rows.push({ header: child.type.name === 'TableHeader', cells });
      }
    }
    if (rows.length > 0) {
      const firstLine = doc.lineAt(table.from);
      const lastLine = doc.lineAt(Math.max(table.from, table.to - 1));
      add(
        firstLine.from,
        lastLine.to,
        Decoration.replace({
          block: true,
          widget: new TableWidget(text.slice(firstLine.from, lastLine.to), text, rows, alignments),
        }),
      );
    }
  }

  /* Raw HTML anchors: render `<a href="...">text</a>` as a clickable link,
     hiding the tags while the cursor is elsewhere. */
  const htmlAnchorRanges: RangeLike[] = [];
  for (let i = 0; i < htmlTags.length; i += 1) {
    const open = htmlTags[i];
    const openText = text.slice(open.from, open.to);
    if (!/^<a(?:\s|>)/i.test(openText)) continue;
    let closeIndex = -1;
    for (let j = i + 1; j < htmlTags.length; j += 1) {
      if (/^<\/a\s*>/i.test(text.slice(htmlTags[j].from, htmlTags[j].to))) {
        closeIndex = j;
        break;
      }
    }
    if (closeIndex === -1) continue;
    const close = htmlTags[closeIndex];
    i = closeIndex;
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(openText);
    const rawHref = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '';
    const href = anchorHref(rawHref);
    if (!href) continue;
    htmlAnchorRanges.push({ from: open.from, to: close.to });
    if (!lineActive(open.from) && !lineActive(close.from)) {
      hide(open.from, open.to);
      hide(close.from, close.to);
      if (close.from > open.to) {
        mark(open.to, close.from, 'cm-link', { 'data-href': href });
      }
    }
  }

  /* Obsidian inline extensions scanned from source text:
     wikilinks, embeds, ==highlight== and #tags. */
  const regexExclusions: RangeLike[] = [
    ...codeRanges,
    ...tableRanges,
    ...calloutBracketRanges,
    ...(frontmatterRange ? [frontmatterRange] : []),
    ...htmlAnchorRanges,
  ];
  const occupied: RangeLike[] = [];
  const wikilinkRanges: RangeLike[] = [];
  const overlapsOccupied = (from: number, to: number): boolean =>
    occupied.some((range) => rangesIntersect(from, to, range.from, range.to));

  const WIKILINK_RE = /(!?)\[\[([^\]\n]+)\]\]/g;
  const HIGHLIGHT_RE = /==([^=\n]+)==/g;
  const TAG_RE = /(^|[\s(])#([\p{L}_][\p{L}\p{N}_\-/]*)/gu;

  for (let lineNo = 1; lineNo <= doc.lines; lineNo += 1) {
    const line = doc.line(lineNo);
    const active = activeLines.has(lineNo);

    WIKILINK_RE.lastIndex = 0;
    let wikiMatch: RegExpExecArray | null;
    while ((wikiMatch = WIKILINK_RE.exec(line.text)) !== null) {
      const from = line.from + wikiMatch.index;
      const to = from + wikiMatch[0].length;
      if (intersectsAny(from, to, regexExclusions)) continue;
      const isEmbed = wikiMatch[1] === '!';
      const inner = wikiMatch[2];
      const pipeAt = inner.indexOf('|');
      const target = pipeAt === -1 ? inner : inner.slice(0, pipeAt);
      const alias = pipeAt === -1 ? null : inner.slice(pipeAt + 1);
      const innerFrom = from + (isEmbed ? 3 : 2);
      const innerTo = to - 2;
      occupied.push({ from, to });
      if (isEmbed) {
        wikilinkRanges.push({ from, to });
        const sizeMatch = alias ? /^(\d+)(?:x\d+)?$/.exec(alias.trim()) : null;
        const width = sizeMatch ? Number(sizeMatch[1]) : undefined;
        const src = isImageTarget(target)
          ? (options.resolveImageSrc?.(target) ?? target)
          : undefined;
        if (!active && src) {
          const alt = target.split('/').pop() ?? target;
          add(
            from,
            to,
            Decoration.replace({ widget: new ImageWidget(src, alt, width, from) }),
          );
        } else {
          mark(from, to, 'cm-embed-chip');
        }
      } else {
        wikilinkRanges.push({ from, to });
        const displayFrom = alias ? innerFrom + pipeAt + 1 : innerFrom;
        if (!active) {
          if (displayFrom > from) hide(from, displayFrom);
          if (innerTo > displayFrom) hide(innerTo, to);
        }
        mark(displayFrom, innerTo, 'cm-wikilink');
      }
    }

    HIGHLIGHT_RE.lastIndex = 0;
    let highlightMatch: RegExpExecArray | null;
    while ((highlightMatch = HIGHLIGHT_RE.exec(line.text)) !== null) {
      const from = line.from + highlightMatch.index;
      const to = from + highlightMatch[0].length;
      if (intersectsAny(from, to, regexExclusions) || overlapsOccupied(from, to)) continue;
      occupied.push({ from, to });
      const innerFrom = from + 2;
      const innerTo = to - 2;
      if (!active) {
        hide(from, innerFrom);
        hide(innerTo, to);
      }
      mark(innerFrom, innerTo, 'cm-highlight');
    }

    TAG_RE.lastIndex = 0;
    let tagMatch: RegExpExecArray | null;
    while ((tagMatch = TAG_RE.exec(line.text)) !== null) {
      const hashAt = tagMatch.index + tagMatch[1].length;
      const from = line.from + hashAt;
      const to = from + 1 + tagMatch[2].length;
      if (intersectsAny(from, to, regexExclusions) || overlapsOccupied(from, to)) continue;
      if (intersectsAny(from, to, wikilinkRanges)) continue;
      occupied.push({ from, to });
      const tagColor = options.resolveTagColor?.(tagMatch[2]);
      mark(
        from,
        to,
        'cm-tag',
        tagColor && /^#[0-9a-fA-F]{3,8}$/.test(tagColor)
          ? {
              style: `--tag-color: ${tagColor}; --tag-bg: color-mix(in srgb, ${tagColor} 18%, transparent)`,
            }
          : undefined,
      );
    }
  }
  void overlapsOccupied;

  /* Markdown links and images (wikilinks above already claimed theirs). */
  const linkExclusions: RangeLike[] = [...wikilinkRanges, ...calloutBracketRanges];
  for (const link of links) {
    if (intersectsAny(link.from, link.to, linkExclusions)) continue;
    const active = lineActive(link.from);
    const source = text.slice(link.from, link.to);

    if (link.kind === 'image') {
      if (!active) {
        let url: string | null = null;
        let alt = '';
        for (let child = link.node.firstChild; child; child = child.nextSibling) {
          if (child.type.name === 'URL') url = text.slice(child.from, child.to);
        }
        const labelRange = linkLabelRange(link.node, text);
        if (labelRange) alt = text.slice(labelRange.from, labelRange.to);
        if (url) {
          const src = options.resolveImageSrc?.(url) ?? url;
          add(
            link.from,
            link.to,
            Decoration.replace({ widget: new ImageWidget(src, alt, undefined, link.from) }),
          );
          continue;
        }
      }
      continue;
    }

    // Plain link or autolink.
    let url: string | null = null;
    const labelChildren: RangeLike[] = [];
    const partsToHide: RangeLike[] = [];
    for (let child = link.node.firstChild; child; child = child.nextSibling) {
      if (child.type.name === 'URL') {
        url = text.slice(child.from, child.to);
        partsToHide.push({ from: child.from, to: child.to });
      } else if (child.type.name === 'LinkMark' || child.type.name === 'LinkTitle') {
        partsToHide.push({ from: child.from, to: child.to });
      } else {
        labelChildren.push({ from: child.from, to: child.to });
      }
    }
    const labelRange = linkLabelRange(link.node, text);
    const isAutolink = source.startsWith('<');
    if (isAutolink) {
      url = source.slice(1, -1);
    }
    const attributes = url ? { 'data-href': url } : undefined;
    if (!active) {
      for (const part of partsToHide) {
        // For autolinks the URL itself stays visible as the label.
        if (isAutolink && url && text.slice(part.from, part.to) === url) continue;
        hide(part.from, part.to);
      }
    }
    if (labelRange) {
      if (isAutolink && url) {
        mark(link.from + 1, link.to - 1, 'cm-link', attributes);
      } else {
        mark(labelRange.from, labelRange.to, 'cm-link', attributes);
      }
    } else {
      for (const labelChild of labelChildren) mark(labelChild.from, labelChild.to, 'cm-link', attributes);
    }
  }

  for (const bareUrl of bareUrls) {
    if (intersectsAny(bareUrl.from, bareUrl.to, linkExclusions)) continue;
    mark(bareUrl.from, bareUrl.to, 'cm-link', { 'data-href': text.slice(bareUrl.from, bareUrl.to) });
  }

  /* Assemble in decoration order: RangeSetBuilder requires ranges sorted
     by start position and then startSide. */
  entries.sort(
    (a, b) => a.from - b.from || a.deco.startSide - b.deco.startSide || a.seq - b.seq,
  );
  const builder = new RangeSetBuilder<Decoration>();
  for (const entry of entries) builder.add(entry.from, entry.to, entry.deco);
  return builder.finish();
}

function linkLabelRange(node: SyntaxNode, text: string): RangeLike | null {
  let start: number | null = null;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.type.name !== 'LinkMark') continue;
    const markText = text.slice(child.from, child.to);
    if (start === null && (markText === '[' || markText === '![')) {
      start = child.to;
    } else if (start !== null && markText === ']') {
      return { from: start, to: child.from };
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Keymaps                                                             */
/* ------------------------------------------------------------------ */

function toggleWrap(view: EditorView, marker: string): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const selected = state.sliceDoc(sel.from, sel.to);
  if (selected.length === 0) {
    view.dispatch({
      changes: { from: sel.from, insert: `${marker}text${marker}` },
      selection: { anchor: sel.from + marker.length, head: sel.from + marker.length + 4 },
    });
    return true;
  }
  if (
    selected.length > marker.length * 2 &&
    selected.startsWith(marker) &&
    selected.endsWith(marker)
  ) {
    view.dispatch({
      changes: [
        { from: sel.from, to: sel.from + marker.length, insert: '' },
        { from: sel.to - marker.length, to: sel.to, insert: '' },
      ],
      selection: {
        anchor: sel.from,
        head: sel.to - marker.length * 2,
      },
    });
    return true;
  }
  view.dispatch({
    changes: [
      { from: sel.from, insert: marker },
      { from: sel.to, insert: marker },
    ],
    selection: {
      anchor: sel.from + marker.length,
      head: sel.to + marker.length,
    },
  });
  return true;
}

function toggleTaskOnCursorLine(view: EditorView): boolean {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.head);
  const match = /\[([ xX])\]/.exec(line.text);
  if (!match) return false;
  const from = line.from + match.index + 1;
  const checked = match[1].toLowerCase() === 'x';
  view.dispatch({ changes: { from, to: from + 1, insert: checked ? ' ' : 'x' } });
  return true;
}

const LIST_LINE_RE = /^(\s*)(?:[-*+]|\d+[.)])\s/;

export function indentSelection(view: EditorView, direction: 1 | -1): boolean {
  const { state } = view;
  const main = state.selection.main;
  const firstLineNo = state.doc.lineAt(main.from).number;
  let lastLineNo = state.doc.lineAt(main.to).number;
  // A selection ending at the start of a line should not indent that line.
  if (main.to > main.from && state.doc.lineAt(main.to).from === main.to) {
    lastLineNo = Math.max(firstLineNo, lastLineNo - 1);
  }
  const lines = [];
  for (let n = firstLineNo; n <= lastLineNo; n += 1) lines.push(state.doc.line(n));
  const isList = lines.some((line) => LIST_LINE_RE.test(line.text));
  const indentLines = isList || !main.empty || lastLineNo > firstLineNo;

  if (direction === 1) {
    if (!indentLines) {
      view.dispatch({
        changes: { from: main.from, insert: '  ' },
        selection: { anchor: main.from + 2 },
        scrollIntoView: true,
        userEvent: 'input',
      });
      return true;
    }
    const changes = lines.map((line) => ({ from: line.from, to: line.from, insert: '  ' }));
    view.dispatch({ changes, userEvent: 'input' });
    return true;
  }

  if (!indentLines) {
    const line = lines[0];
    const leading = /^( {1,2}|\t)/.exec(line.text);
    if (leading) {
      view.dispatch({
        changes: { from: line.from, to: line.from + leading[1].length, insert: '' },
        userEvent: 'input',
      });
      return true;
    }
    const beforeStart = Math.max(line.from, main.from - 2);
    const before = state.doc.sliceString(beforeStart, main.from);
    if (before.endsWith('  ')) {
      view.dispatch({
        changes: { from: main.from - 2, to: main.from, insert: '' },
        userEvent: 'input',
      });
    } else if (before.endsWith(' ') || before.endsWith('\t')) {
      view.dispatch({
        changes: { from: main.from - 1, to: main.from, insert: '' },
        userEvent: 'input',
      });
    }
    return true;
  }

  const changes: Array<{ from: number; to: number; insert: string }> = [];
  for (const line of lines) {
    if (line.text.startsWith('  ')) {
      changes.push({ from: line.from, to: line.from + 2, insert: '' });
    } else if (line.text.startsWith('\t')) {
      changes.push({ from: line.from, to: line.from + 1, insert: '' });
    } else if (line.text.startsWith(' ')) {
      changes.push({ from: line.from, to: line.from + 1, insert: '' });
    }
  }
  if (changes.length > 0) view.dispatch({ changes, userEvent: 'input' });
  return true;
}

const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false });
const EMPTY_LIST_LINE_RE = /^(\s*)([-*+]|\d+[.)])([ \t]*)$/;
const LIST_LINE_START_RE = /^\s*(?:[-*+]|\d+[.)])(?:[ \t]+|$)/;
const EMPTY_QUOTE_LINE_RE = /^(\s*>+)([ \t]*)$/;
const QUOTE_LINE_START_RE = /^\s*>/;

/**
 * Enter handling for markdown. CodeMirror's stock command deletes a list
 * marker when Enter is pressed on an empty item, which makes typing `1.` or
 * `-` followed by Enter erase what you just typed. For a fresh marker-only
 * line we keep the marker and start the next list item instead; normal
 * continuation and exiting a list after content still go through CodeMirror.
 */
export function handleMarkdownEnter(view: EditorView): boolean {
  const { state } = view;
  const { main } = state.selection;
  if (!main.empty || state.selection.ranges.length !== 1) return continueMarkup(view);
  const line = state.doc.lineAt(main.head);

  const marker = EMPTY_LIST_LINE_RE.exec(line.text);
  if (marker) {
    const markerEnd = line.from + marker[1].length + marker[2].length;
    if (main.head < markerEnd) return continueMarkup(view);
    const prev = line.number > 1 ? state.doc.line(line.number - 1) : null;
    const prevIsList = prev !== null && LIST_LINE_START_RE.test(prev.text);
    if (prevIsList) {
      const prevBody = prev!.text.replace(LIST_LINE_START_RE, '');
      if (prevBody.trim().length > 0) {
        // Enter on an empty item after content: standard list exit.
        return continueMarkup(view);
      }
      // Repeated Enter on empty items: clear this line's marker to a blank line.
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: '' },
        selection: { anchor: line.from },
        scrollIntoView: true,
        userEvent: 'input',
      });
      return true;
    }
    const indent = marker[1];
    const rawMarker = marker[2];
    const hasSpace = marker[3].length > 0;
    const ordered = /^(\d+)([.)])$/.exec(rawMarker);
    const nextMarker = ordered ? `${Number(ordered[1]) + 1}${ordered[2]}` : rawMarker;
    const insert = `${hasSpace ? '' : ' '}\n${indent}${nextMarker} `;
    view.dispatch({
      changes: { from: line.to, insert },
      selection: { anchor: line.to + insert.length },
      scrollIntoView: true,
      userEvent: 'input',
    });
    return true;
  }

  const quote = EMPTY_QUOTE_LINE_RE.exec(line.text);
  if (quote) {
    const markerEnd = line.from + quote[1].length;
    if (main.head >= markerEnd) {
      const prev = line.number > 1 ? state.doc.line(line.number - 1) : null;
      if (!prev || !QUOTE_LINE_START_RE.test(prev.text)) {
        const prefix = quote[1].replace(/[ \t]+$/, '');
        const insert = `\n${prefix} `;
        view.dispatch({
          changes: { from: line.to, insert },
          selection: { anchor: line.to + insert.length },
          scrollIntoView: true,
          userEvent: 'input',
        });
        return true;
      }
    }
  }

  return continueMarkup(view);
}

export const livePreviewKeymap = Prec.highest(
  keymap.of([
    { key: 'Mod-b', run: (view) => toggleWrap(view, '**') },
    { key: 'Mod-i', run: (view) => toggleWrap(view, '*') },
    { key: 'Mod-Enter', run: toggleTaskOnCursorLine },
    { key: 'Enter', run: handleMarkdownEnter },
    { key: 'Tab', run: (view) => indentSelection(view, 1) },
    { key: 'Shift-Tab', run: (view) => indentSelection(view, -1) },
  ]),
);

/* ------------------------------------------------------------------ */
/* Extension                                                           */
/* ------------------------------------------------------------------ */

const setFocused = StateEffect.define<boolean>();

export function livePreview(options: LivePreviewOptions = {}): Extension {
  const focusedField = StateField.define<boolean>({
    create: () => false,
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setFocused)) return effect.value;
      }
      return value;
    },
  });

  // Decorations live in StateFields rather than a ViewPlugin: CodeMirror
  // only allows state fields to replace line breaks / emit block widgets,
  // which the table, horizontal-rule and frontmatter widgets need.
  const decorations = StateField.define<RangeSet<Decoration>>({
    create(state) {
      return buildLivePreviewDecorations(state, syntaxTree(state), {
        ...options,
        focused: state.field(focusedField),
      });
    },
    update(value, tr) {
      const tree = syntaxTree(tr.state);
      const selectionChanged =
        tr.selection !== undefined || tr.startState.selection !== tr.state.selection;
      const focused = tr.state.field(focusedField);
      // When the extension is reconfigured (e.g. tag colors change), the new
      // field does not exist in the start state yet.
      const previousFocused = tr.startState.field(focusedField, false);
      const focusChanged = previousFocused !== focused;
      if (tr.docChanged || selectionChanged || focusChanged || tree !== syntaxTree(tr.startState)) {
        return buildLivePreviewDecorations(tr.state, tree, { ...options, focused });
      }
      return value;
    },
    provide: (field) => EditorView.decorations.from(field),
  });

  const focusEffect = EditorView.focusChangeEffect.of((_state, focusing) =>
    setFocused.of(focusing),
  );

  const openLinks = EditorView.domEventHandlers({
    click(event) {
      if (!(event.metaKey || event.ctrlKey)) return false;
      const target = event.target as HTMLElement | null;
      const el = target?.closest?.<HTMLElement>('[data-href]');
      const href = el?.getAttribute('data-href');
      if (!href) return false;
      event.preventDefault();
      window.open(href, '_blank', 'noopener,noreferrer');
      return true;
    },
  });

  return [focusedField, focusEffect, decorations, livePreviewKeymap, openLinks];
}
