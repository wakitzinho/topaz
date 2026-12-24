import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { Decoration } from '@codemirror/view';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import {
  buildLivePreviewDecorations,
  calloutMeta,
  livePreview,
  parseFrontmatter,
  resolveAttachmentSrc,
  tableAlignments,
} from './livePreview';

interface DecoSummary {
  from: number;
  to: number;
  /** CSS class of a mark/line decoration, or widget constructor name. */
  kind: string;
  innerText?: string;
  widget?: unknown;
  attributes?: Record<string, string>;
}

const FULL_DOC = [
  '# Heading one',
  '',
  'A **bold** and *italic* and ~~struck~~ and ==marked== and `code` word.',
  '',
  '> quoted text',
  '> [!warning] Watch out',
  '> callout body line',
  '',
  '- bullet one',
  '- bullet two',
  '',
  '1. first',
  '1. second',
  '1. third',
  '',
  '- [ ] open task',
  '- [x] done task',
  '',
  '| name | value |',
  '| :--- | ---: |',
  '| yo | **2** |',
  '',
  '```ts',
  'const answer = 42;',
  '```',
  '',
  '---',
  '',
  'See [[Some Note|the alias]] and #project/topaz and [site](https://example.com).',
  '',
  '![alt text](images/pic.png)',
  '',
  'Trailing paragraph.',
].join('\n');

/** Build decorations with the cursor parked on `cursor` (default: end). */
function summarize(doc: string, cursor = doc.length, options = {}) {
  const state = EditorState.create({
    doc,
    selection: { anchor: cursor },
    extensions: [markdown({ base: markdownLanguage, addKeymap: false })],
  });
  const tree = markdownLanguage.parser.parse(doc);
  const set = buildLivePreviewDecorations(state, tree, options);
  const out: DecoSummary[] = [];
  const cursorObj = set.iter();
  while (cursorObj.value) {
    const deco = cursorObj.value as Decoration;
    const spec = deco.spec as {
      class?: string;
      attributes?: Record<string, string>;
      widget?: { constructor: { name: string } } & Record<string, unknown>;
    };
    if (spec.widget) {
      out.push({
        from: cursorObj.from,
        to: cursorObj.to,
        kind: spec.widget.constructor.name,
        innerText: typeof spec.widget.text === 'string' ? spec.widget.text : undefined,
        widget: spec.widget,
      });
    } else {
      out.push({
        from: cursorObj.from,
        to: cursorObj.to,
        // Marks carry `class` on the spec; line decorations carry it in attributes.
        kind: spec.class ?? spec.attributes?.class ?? '(hidden)',
        attributes: spec.attributes,
      });
    }
    cursorObj.next();
  }
  return out;
}

function hiddenRanges(doc: string, cursor = doc.length, options = {}) {
  return summarize(doc, cursor, options)
    .filter((entry) => entry.kind === '(hidden)')
    .map((entry) => doc.slice(entry.from, entry.to));
}

function widgetsOfKind(doc: string, kind: string, cursor = doc.length, options = {}) {
  return summarize(doc, cursor, options).filter((entry) => entry.kind === kind);
}

describe('live preview decorations', () => {
  it('hides heading, emphasis and code markers away from the cursor', () => {
    const hidden = hiddenRanges(FULL_DOC);
    expect(hidden).toContain('# ');
    expect(hidden).toContain('**');
    expect(hidden).toContain('*');
    expect(hidden).toContain('~~');
    expect(hidden).toContain('==');
    expect(hidden).toContain('`');
  });

  it('reveals markers on the cursor line only', () => {
    const boldLine = FULL_DOC.indexOf('**bold**');
    const hidden = hiddenRanges(FULL_DOC, boldLine + 2);
    expect(hidden).not.toContain('**');
    // The whole line is revealed, including its other markers.
    expect(hidden).not.toContain('~~');
    // Markers on other lines stay hidden.
    expect(hidden).toContain('# ');
    expect(hidden).toContain('> ');
  });

  it('renders blockquotes with the > marker hidden and a line class', () => {
    const summaries = summarize(FULL_DOC);
    const quoteLines = summaries.filter((e) => e.attributes?.class?.includes('cm-blockquote'));
    expect(quoteLines.length).toBeGreaterThan(0);
    expect(hiddenRanges(FULL_DOC)).toContain('> ');
  });

  it('turns > [!warning] into a labelled callout with title and body lines', () => {
    const labels = widgetsOfKind(FULL_DOC, 'CalloutLabelWidget');
    expect(labels).toHaveLength(1);
    expect(labels[0].widget).toMatchObject({ label: 'Warning', category: 'warning' });

    const summaries = summarize(FULL_DOC);
    expect(summaries.some((e) => e.kind === 'cm-callout-title')).toBe(true);
    expect(summaries.some((e) => e.attributes?.class?.includes('cm-callout-body'))).toBe(true);
    const title = FULL_DOC.slice(
      summaries.find((e) => e.kind === 'cm-callout-title')!.from,
      summaries.find((e) => e.kind === 'cm-callout-title')!.to,
    );
    expect(title).toBe('Watch out');
  });

  it('renders bullets, sequential ordered numbers and task widgets', () => {
    const bullets = widgetsOfKind(FULL_DOC, 'BulletWidget');
    const bulletTexts = bullets.map((b) => b.innerText);
    expect(bulletTexts).toContain('•');
    // Ordered lists written as 1./1./1. display sequentially.
    const numbers = bullets.filter((b) => b.kind === 'BulletWidget' && b.innerText?.endsWith('.'));
    expect(numbers.map((b) => b.innerText)).toEqual(['1.', '2.', '3.']);

    const tasks = widgetsOfKind(FULL_DOC, 'CheckboxWidget');
    expect(tasks.map((t) => (t.widget as { checked: boolean }).checked)).toEqual([false, true]);
  });

  it('shows list source markers when the cursor is on a list line', () => {
    const itemAt = FULL_DOC.indexOf('- bullet one');
    const bullets = widgetsOfKind(FULL_DOC, 'BulletWidget', itemAt + 3);
    // The active item keeps its '-' source; the other bullet still renders.
    expect(bullets.some((b) => b.from === itemAt)).toBe(false);
    expect(bullets.length).toBeLessThan(widgetsOfKind(FULL_DOC, 'BulletWidget').length);
  });

  it('renders a table widget and reveals raw source inside the table', () => {
    const tables = widgetsOfKind(FULL_DOC, 'TableWidget');
    expect(tables).toHaveLength(1);
    const widget = tables[0].widget as { rows: Array<{ header: boolean; cells: unknown[] }>; alignments: string[] };
    expect(widget.rows).toHaveLength(2);
    expect(widget.rows[0].header).toBe(true);
    expect(widget.rows[0].cells).toHaveLength(2);
    expect(widget.alignments).toEqual(['left', 'right']);

    const cellAt = FULL_DOC.indexOf('yo');
    const activeTables = widgetsOfKind(FULL_DOC, 'TableWidget', cellAt);
    expect(activeTables).toHaveLength(0);
    const summaries = summarize(FULL_DOC, cellAt);
    expect(summaries.some((e) => e.attributes?.class?.includes('cm-table-source-line'))).toBe(true);
  });

  it('renders horizontal rules, fenced code and links', () => {
    expect(widgetsOfKind(FULL_DOC, 'HorizontalRuleWidget')).toHaveLength(1);

    const summaries = summarize(FULL_DOC);
    expect(summaries.some((e) => e.attributes?.class?.includes('cm-code-line'))).toBe(true);
    expect(summaries.some((e) => e.kind === 'cm-code-info')).toBe(true);

    const hidden = hiddenRanges(FULL_DOC);
    expect(hidden).toContain('```');
    // Link syntax (brackets, parens, URL) is hidden away from the cursor.
    expect(hidden).toContain('[');
    expect(hidden).toContain(']');
    expect(hidden).toContain('(');
    expect(hidden).toContain(')');
    expect(hidden).toContain('https://example.com');
  });

  it('renders wikilink aliases, tags and highlights', () => {
    const summaries = summarize(FULL_DOC);
    const wiki = summaries.find((e) => e.kind === 'cm-wikilink');
    expect(wiki).toBeTruthy();
    expect(FULL_DOC.slice(wiki!.from, wiki!.to)).toBe('the alias');

    const tag = summaries.find((e) => e.kind === 'cm-tag');
    expect(tag).toBeTruthy();
    expect(FULL_DOC.slice(tag!.from, tag!.to)).toBe('#project/topaz');

    const highlight = summaries.find((e) => e.kind === 'cm-highlight');
    expect(FULL_DOC.slice(highlight!.from, highlight!.to)).toBe('marked');
  });

  it('renders markdown images through the resolver', () => {
    const images = widgetsOfKind(FULL_DOC, 'ImageWidget', FULL_DOC.length, {
      resolveImageSrc: (target: string) => resolveAttachmentSrc('vault', 'note.md', target),
    });
    expect(images).toHaveLength(1);
    expect(images[0].widget).toMatchObject({
      src: '/api/vaults/vault/attachments/images/pic.png',
      alt: 'alt text',
    });
  });

  it('renders frontmatter as a properties widget, revealing it on click-in', () => {
    const doc = '---\ntitle: Hello\ntags: [a, b]\n---\n\nBody text.';
    const widgets = widgetsOfKind(doc, 'FrontmatterWidget');
    expect(widgets).toHaveLength(1);
    const widget = widgets[0].widget as { entries: Array<{ key: string; value: string }> };
    expect(widget.entries).toEqual([
      { key: 'title', value: 'Hello', from: 4 },
      { key: 'tags', value: '[a, b]', from: 17 },
    ]);

    // Cursor inside the frontmatter: source lines instead of the widget.
    expect(widgetsOfKind(doc, 'FrontmatterWidget', 6)).toHaveLength(0);
  });

  it('does not treat a lone leading --- as frontmatter', () => {
    const doc = '---\n\nNo closing fence here.';
    expect(widgetsOfKind(doc, 'FrontmatterWidget')).toHaveLength(0);
  });

  it('mounts in a live EditorView with block widgets and reveals source on selection', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const doc = [
      '---',
      'title: Demo',
      '---',
      '',
      '> [!warning] Watch out',
      '> body text',
      '',
      '- item',
      '',
      '| 1 | 2 |',
      '| --- | --- |',
      '| yo | **2** |',
      '',
      '---',
      '',
      '![alt](pic.png)',
    ].join('\n');
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        // Blank line between the list and the table keeps every widget inactive.
        selection: { anchor: doc.indexOf('\n\n| 1 |') + 1 },
        extensions: [
          markdown({ base: markdownLanguage, addKeymap: false }),
          livePreview({ resolveImageSrc: (target) => resolveAttachmentSrc('v', 'n.md', target) }),
        ],
      }),
    });
    try {
      expect(parent.querySelector('.cm-table-widget')).toBeTruthy();
      expect(parent.querySelector('.cm-properties')).toBeTruthy();
      expect(parent.querySelector('.cm-hr-widget')).toBeTruthy();
      expect(parent.querySelector('.cm-image-widget')).toBeTruthy();
      expect(parent.querySelector('.cm-callout')).toBeTruthy();
      expect(parent.querySelector('.cm-callout-label')).toBeTruthy();

      // Moving the cursor into the table swaps the widget for raw source.
      const cellAt = doc.indexOf('| yo |');
      view.dispatch({ selection: { anchor: cellAt } });
      expect(parent.querySelector('.cm-table-widget')).toBeNull();
      expect(parent.querySelector('.cm-table-source-line')).toBeTruthy();

      // Moving the cursor into frontmatter reveals its raw lines.
      view.dispatch({ selection: { anchor: 5 } });
      expect(parent.querySelector('.cm-properties')).toBeNull();
      expect(parent.querySelector('.cm-frontmatter-line')).toBeTruthy();
    } finally {
      view.destroy();
      parent.remove();
    }
  });
});

describe('live preview helpers', () => {
  it('parses table alignments', () => {
    expect(tableAlignments('| :--- | ---: | :---: | --- |')).toEqual([
      'left',
      'right',
      'center',
      'left',
    ]);
  });

  it('maps callout types to labels and categories', () => {
    expect(calloutMeta('note')).toMatchObject({ label: 'Note', category: 'gold' });
    expect(calloutMeta('danger')).toMatchObject({ label: 'Danger', category: 'danger' });
    expect(calloutMeta('success')).toMatchObject({ label: 'Success', category: 'success' });
    expect(calloutMeta('quote')).toMatchObject({ label: 'Quote', category: 'neutral' });
    expect(calloutMeta('custom-thing').label).toBe('Custom thing');
  });

  it('parses and rejects frontmatter', () => {
    expect(parseFrontmatter('---\na: 1\n---\nbody')?.entries).toHaveLength(1);
    expect(parseFrontmatter('# Heading\n---\nnot frontmatter')).toBeNull();
    expect(parseFrontmatter('---\nunclosed: true\nbody')).toBeNull();
  });

  it('resolves attachment targets relative to the note, clamped to the vault', () => {
    expect(resolveAttachmentSrc('v', 'folder/note.md', 'img.png')).toBe(
      '/api/vaults/v/attachments/folder/img.png',
    );
    expect(resolveAttachmentSrc('v', 'folder/note.md', '../shared/pic.png')).toBe(
      '/api/vaults/v/attachments/shared/pic.png',
    );
    expect(resolveAttachmentSrc('v', 'note.md', '../../etc/passwd')).toBe(
      '/api/vaults/v/attachments/etc/passwd',
    );
    expect(resolveAttachmentSrc('v', 'folder/note.md', '/rooted.png')).toBe(
      '/api/vaults/v/attachments/rooted.png',
    );
    expect(resolveAttachmentSrc('v', 'note.md', 'https://cdn.example.com/a.png')).toBe(
      'https://cdn.example.com/a.png',
    );
  });
});
