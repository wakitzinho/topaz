/**
 * Lightweight markdown parser for read-only previews (canvas cards, note
 * previews). Supports the Obsidian subset Topaz renders in live preview:
 * headings, paragraphs, lists/tasks, blockquotes, callouts, code fences,
 * rules, tables, wikilinks, embeds, tags, links and emphasis.
 */

export type MarkdownAlign = 'left' | 'center' | 'right';

export interface MarkdownListItem {
  text: string;
  depth: number;
  checked?: boolean;
}

export type MarkdownBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'callout'; type: string; title: string; body: string }
  | { kind: 'list'; ordered: boolean; items: MarkdownListItem[] }
  | { kind: 'hr' }
  | {
      kind: 'table';
      header: string[];
      alignments: MarkdownAlign[];
      rows: string[][];
    };

export type CalloutCategory = 'gold' | 'warning' | 'danger' | 'success' | 'neutral';

const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const HR_RE = /^([-*_])(?:\s*\1){2,}\s*$/;
const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const FENCE_RE = /^(`{3,}|~{3,})\s*(\S*)/;
const TABLE_DELIMITER_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const CALLOUT_RE = /^\[!([A-Za-z][A-Za-z0-9_-]*)\]([+-]?)\s*(.*)$/;

function indentWidth(raw: string): number {
  let width = 0;
  for (const char of raw) {
    if (char === '\t') width += 2;
    else if (char === ' ') width += 1;
    else break;
  }
  return width;
}

export function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

export function calloutCategory(type: string): CalloutCategory {
  const lower = type.toLowerCase();
  if (['success', 'check', 'done'].includes(lower)) return 'success';
  if (['failure', 'fail', 'missing', 'danger', 'error', 'bug'].includes(lower)) {
    return 'danger';
  }
  if (['warning', 'caution', 'attention', 'important'].includes(lower)) return 'warning';
  if (['quote', 'cite'].includes(lower)) return 'neutral';
  return 'gold';
}

function isTableStart(lines: string[], index: number): boolean {
  if (index + 1 >= lines.length) return false;
  const current = lines[index];
  const next = lines[index + 1];
  if (!current.includes('|')) return false;
  return TABLE_DELIMITER_RE.test(next);
}

function startsBlock(lines: string[], index: number): boolean {
  const line = lines[index];
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (FENCE_RE.test(trimmed)) return true;
  if (HEADING_RE.test(trimmed)) return true;
  if (HR_RE.test(trimmed)) return true;
  if (trimmed.startsWith('>')) return true;
  if (LIST_RE.test(line)) return true;
  if (isTableStart(lines, index)) return true;
  return false;
}

function skipFrontmatter(lines: string[]): number {
  if (lines[0]?.trim() !== '---') return 0;
  for (let index = 1; index < Math.min(lines.length, 500); index += 1) {
    const trimmed = lines[index].trim();
    if (trimmed === '---' || trimmed === '...') return index + 1;
  }
  return 0;
}

export function parseMarkdownBlocks(source: string): MarkdownBlock[] {
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  let index = skipFrontmatter(lines);
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push({ kind: 'paragraph', text: paragraph.join(' ') });
    paragraph = [];
  };

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      flushParagraph();
      index += 1;
      continue;
    }

    const fenceMatch = FENCE_RE.exec(trimmed);
    if (fenceMatch) {
      flushParagraph();
      const fenceChar = fenceMatch[1][0];
      const fenceLength = fenceMatch[1].length;
      const lang = fenceMatch[2] ?? '';
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length) {
        const candidate = lines[index].trim();
        const run = candidate.split('').findIndex((char) => char !== fenceChar);
        const runLength = run === -1 ? candidate.length : run;
        if (runLength >= fenceLength && candidate.slice(runLength).trim() === '') {
          index += 1;
          break;
        }
        codeLines.push(lines[index]);
        index += 1;
      }
      blocks.push({ kind: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch) {
      flushParagraph();
      const text = headingMatch[2].replace(/\s+#+\s*$/, '').trim();
      blocks.push({ kind: 'heading', level: headingMatch[1].length, text });
      index += 1;
      continue;
    }

    if (HR_RE.test(trimmed)) {
      flushParagraph();
      blocks.push({ kind: 'hr' });
      index += 1;
      continue;
    }

    if (trimmed.startsWith('>')) {
      flushParagraph();
      const quoteLines: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith('>')) {
        quoteLines.push(lines[index].replace(/^\s*>\s?/, ''));
        index += 1;
      }
      const callout = CALLOUT_RE.exec(quoteLines[0] ?? '');
      if (callout) {
        const type = callout[1];
        const title =
          callout[3].trim() || type.charAt(0).toUpperCase() + type.slice(1).toLowerCase();
        blocks.push({
          kind: 'callout',
          type: type.toLowerCase(),
          title,
          body: quoteLines.slice(1).join('\n'),
        });
      } else {
        blocks.push({ kind: 'quote', lines: quoteLines });
      }
      continue;
    }

    if (isTableStart(lines, index)) {
      flushParagraph();
      const header = splitTableRow(lines[index]);
      const alignments: MarkdownAlign[] = splitTableRow(lines[index + 1]).map((cell) => {
        const starts = cell.startsWith(':');
        const ends = cell.endsWith(':');
        if (starts && ends) return 'center';
        if (ends) return 'right';
        if (starts) return 'left';
        return 'left';
      });
      index += 2;
      const rows: string[][] = [];
      while (
        index < lines.length &&
        lines[index].trim() !== '' &&
        lines[index].includes('|') &&
        !FENCE_RE.test(lines[index].trim())
      ) {
        rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      blocks.push({ kind: 'table', header, alignments, rows });
      continue;
    }

    const listMatch = LIST_RE.exec(line);
    if (listMatch) {
      flushParagraph();
      const ordered = /\d/.test(listMatch[2]);
      const items: MarkdownListItem[] = [];
      while (index < lines.length) {
        const itemMatch = LIST_RE.exec(lines[index]);
        if (!itemMatch) {
          if (lines[index].trim() === '') break;
          const indented = indentWidth(lines[index]) > 0;
          if (indented && items.length > 0) {
            items[items.length - 1].text += ` ${lines[index].trim()}`;
            index += 1;
            continue;
          }
          break;
        }
        if (/\d/.test(itemMatch[2]) !== ordered) break;
        let text = itemMatch[3];
        let checked: boolean | undefined;
        const task = /^\[([ xX])\]\s+(.*)$/.exec(text);
        if (task) {
          checked = task[1].toLowerCase() === 'x';
          text = task[2];
        }
        items.push({
          text,
          depth: Math.floor(indentWidth(itemMatch[1]) / 2),
          ...(checked === undefined ? {} : { checked }),
        });
        index += 1;
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }

    paragraph.push(trimmed);
    index += 1;
    if (index < lines.length && startsBlock(lines, index)) {
      flushParagraph();
    }
  }
  flushParagraph();
  return blocks;
}
