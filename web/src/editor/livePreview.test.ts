import { describe, expect, it, vi } from 'vitest';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { Decoration } from '@codemirror/view';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import {
  buildLivePreviewDecorations,
  calloutMeta,
  handleMarkdownEnter,
  indentSelection,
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

  it('renders horizontal rules, fenced code blocks and links', () => {
    expect(widgetsOfKind(FULL_DOC, 'HorizontalRuleWidget')).toHaveLength(1);

    const codeBlocks = widgetsOfKind(FULL_DOC, 'CodeBlockWidget');
    expect(codeBlocks).toHaveLength(1);
    expect(codeBlocks[0].widget).toMatchObject({
      code: 'const answer = 42;',
      lang: 'ts',
    });

    // With the cursor inside the fence, raw source lines are shown instead.
    const codeAt = FULL_DOC.indexOf('const answer');
    expect(widgetsOfKind(FULL_DOC, 'CodeBlockWidget', codeAt)).toHaveLength(0);
    const summaries = summarize(FULL_DOC, codeAt);
    expect(summaries.some((e) => e.attributes?.class?.includes('cm-code-line'))).toBe(true);
    expect(summaries.some((e) => e.kind === 'cm-code-info')).toBe(true);

    const hidden = hiddenRanges(FULL_DOC);
    // Link syntax (brackets, parens, URL) is hidden away from the cursor.
    expect(hidden).toContain('[');
    expect(hidden).toContain(']');
    expect(hidden).toContain('(');
    expect(hidden).toContain(')');
    expect(hidden).toContain('https://example.com');
  });

  it('uses a hollow bullet for indented list items', () => {
    const doc = '- top\n  - nested\n    - deep\n\nparagraph';
    const bullets = widgetsOfKind(doc, 'BulletWidget', doc.length);
    expect(bullets.map((b) => b.innerText)).toEqual(['•', '◦', '•']);
  });

  it('mounts code blocks with a copy button', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const original = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const doc = '```ts\nconst a = 1;\n```\n\nafter';
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        selection: { anchor: doc.length },
        extensions: [
          markdown({ base: markdownLanguage, addKeymap: false }),
          livePreview(),
        ],
      }),
    });
    try {
      expect(parent.querySelector('.cm-code-block')).toBeTruthy();
      expect(parent.querySelector('.cm-code-block-header')).toBeNull();
      const button = parent.querySelector('.cm-code-block-copy') as HTMLButtonElement;
      expect(button).toBeTruthy();
      expect(button.querySelector('svg')).toBeTruthy();
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(writeText).toHaveBeenCalledWith('const a = 1;');
      expect(button.getAttribute('aria-label')).toBe('code copied');
      expect(button.classList.contains('is-copied')).toBe(true);
    } finally {
      view.destroy();
      parent.remove();
      Object.defineProperty(navigator, 'clipboard', {
        value: original,
        configurable: true,
      });
    }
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

  it('colors tags with the matching group color', () => {
    const colored = summarize(FULL_DOC, FULL_DOC.length, {
      resolveTagColor: (tag: string) =>
        tag === 'project/topaz' ? '#57ab6d' : undefined,
    });
    const tag = colored.find((e) => e.kind === 'cm-tag');
    expect(tag).toBeTruthy();
    expect(tag!.attributes?.style).toContain('--tag-color: #57ab6d');

    const plain = summarize(FULL_DOC);
    const plainTag = plain.find((e) => e.kind === 'cm-tag');
    expect(plainTag!.attributes?.style).toBeUndefined();
  });

  it('reconfigures tag colors through a compartment without throwing', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const compartment = new Compartment();
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: 'hello #work',
        extensions: [
          markdown({ base: markdownLanguage, addKeymap: false }),
          compartment.of(livePreview({ resolveTagColor: () => undefined })),
        ],
      }),
    });
    try {
      const before = parent.querySelector('.cm-tag') as HTMLElement | null;
      expect(before).toBeTruthy();
      expect(before!.style.getPropertyValue('--tag-color')).toBe('');

      view.dispatch({
        effects: compartment.reconfigure(
          livePreview({
            resolveTagColor: (tag) => (tag === 'work' ? '#57ab6d' : undefined),
          }),
        ),
      });

      const after = parent.querySelector('.cm-tag') as HTMLElement | null;
      expect(after).toBeTruthy();
      expect(after!.style.getPropertyValue('--tag-color')).toBe('#57ab6d');
    } finally {
      view.destroy();
      parent.remove();
    }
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

  it('renders raw HTML anchors, including markdown links in the href', () => {
    const doc =
      'Look <a href="[Revolut Chinese AI model cuts coding costs by 90% | Cybernews](https://cybernews.com/ai-news/revolut-chinese-models/)">and how they cut AI costs by over 10x</a> and <a href="https://example.com">site</a>\n\nTrailing paragraph.';
    const summaries = summarize(doc, doc.length);
    const links = summaries.filter((entry) => entry.kind === 'cm-link');
    expect(links).toHaveLength(2);
    expect(links[0].attributes?.['data-href']).toBe(
      'https://cybernews.com/ai-news/revolut-chinese-models/',
    );
    expect(doc.slice(links[0].from, links[0].to)).toBe(
      'and how they cut AI costs by over 10x',
    );
    expect(links[1].attributes?.['data-href']).toBe('https://example.com');
    expect(doc.slice(links[1].from, links[1].to)).toBe('site');

    const hidden = hiddenRanges(doc);
    expect(hidden).toContain(
      '<a href="[Revolut Chinese AI model cuts coding costs by 90% | Cybernews](https://cybernews.com/ai-news/revolut-chinese-models/)">',
    );
    expect(hidden).toContain('</a>');

    // With the cursor on the anchor line the raw tags stay visible.
    expect(hiddenRanges(doc, 10)).not.toContain('</a>');
  });

  it('does not link unsafe raw HTML anchor schemes', () => {
    const doc = '<a href="javascript:alert(1)">click</a>\n\nTrailing paragraph.';
    expect(summarize(doc, doc.length).some((entry) => entry.kind === 'cm-link')).toBe(
      false,
    );
    expect(hiddenRanges(doc)).toEqual([]);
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

  it('renders everything while unfocused, then reveals source on the focused line', () => {
    const doc = '**bold** text\n\n| 1 | 2 |\n| --- | --- |\n| yo | 2 |';
    // Cursor parked on line 1, but editor is not focused: still fully rendered.
    const state = EditorState.create({
      doc,
      selection: { anchor: 2 },
      extensions: [markdown({ base: markdownLanguage, addKeymap: false })],
    });
    const tree = markdownLanguage.parser.parse(doc);
    const unfocused = buildLivePreviewDecorations(state, tree, { focused: false });
    const hiddenUnfocused: string[] = [];
    const iterU = unfocused.iter();
    while (iterU.value) {
      const spec = iterU.value.spec as { class?: string; widget?: unknown };
      if (!spec.class && !spec.widget) {
        hiddenUnfocused.push(doc.slice(iterU.from, iterU.to));
      }
      iterU.next();
    }
    expect(hiddenUnfocused).toContain('**');
    expect(widgetsOfKind(doc, 'TableWidget', 2, { focused: false })).toHaveLength(1);

    // Focused on line 1: its markers reveal; the table stays rendered.
    expect(hiddenRanges(doc, 2, { focused: true })).not.toContain('**');
    expect(widgetsOfKind(doc, 'TableWidget', 2, { focused: true })).toHaveLength(1);
  });

  it('mounts in a live EditorView with block widgets and reveals source when focused', async () => {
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

      // Moving the selection while the editor is unfocused still renders
      // everything (the stored cursor must not reveal raw source).
      const cellAt = doc.indexOf('| yo |');
      view.dispatch({ selection: { anchor: cellAt } });
      expect(parent.querySelector('.cm-table-widget')).toBeTruthy();

      // Focusing the editor and moving the cursor into the table swaps the
      // widget for raw source on that active block.
      view.focus();
      await new Promise((resolve) => setTimeout(resolve, 30));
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

describe('handleMarkdownEnter', () => {
  function runEnter(doc: string) {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const state = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [markdown({ base: markdownLanguage, addKeymap: false })],
    });
    ensureSyntaxTree(state, doc.length, 1000);
    const view = new EditorView({ state, parent });
    try {
      const handled = handleMarkdownEnter(view);
      return {
        handled,
        doc: view.state.doc.toString(),
        cursor: view.state.selection.main.head,
      };
    } finally {
      view.destroy();
      parent.remove();
    }
  }

  it('keeps a typed bullet marker and starts the next item', () => {
    expect(runEnter('-')).toMatchObject({ handled: true, doc: '- \n- ', cursor: 5 });
    expect(runEnter('- ')).toMatchObject({ handled: true, doc: '- \n- ', cursor: 5 });
  });

  it('keeps a typed ordered marker and numbers the next item', () => {
    expect(runEnter('1.')).toMatchObject({ handled: true, doc: '1. \n2. ', cursor: 7 });
    expect(runEnter('1. ')).toMatchObject({ handled: true, doc: '1. \n2. ', cursor: 7 });
    expect(runEnter('9)')).toMatchObject({ handled: true, doc: '9) \n10) ', cursor: 8 });
  });

  it('continues normal list items with content', () => {
    expect(runEnter('- item')).toMatchObject({ handled: true, doc: '- item\n- ' });
    expect(runEnter('1. item')).toMatchObject({ handled: true, doc: '1. item\n2. ' });
  });

  it('keeps a typed blockquote marker and starts the next quoted line', () => {
    expect(runEnter('> ')).toMatchObject({ handled: true, doc: '> \n> ' });
    expect(runEnter('> quote')).toMatchObject({ handled: true, doc: '> quote\n> ' });
  });

  it('exits a list when Enter is pressed twice on an empty item', () => {
    const result = runEnter('- item\n- ');
    expect(result.handled).toBe(true);
    expect(result.doc).toBe('- item\n');
  });
});

describe('indentSelection', () => {
  function runIndent(doc: string, anchor: number, head: number, direction: 1 | -1) {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        selection: { anchor, head },
        extensions: [markdown({ base: markdownLanguage, addKeymap: false })],
      }),
    });
    try {
      indentSelection(view, direction);
      return view.state.doc.toString();
    } finally {
      view.destroy();
      parent.remove();
    }
  }

  it('inserts two spaces at the cursor outside lists', () => {
    expect(runIndent('hello', 5, 5, 1)).toBe('hello  ');
    expect(runIndent('hello', 2, 2, 1)).toBe('he  llo');
  });

  it('indents and dedents list lines', () => {
    expect(runIndent('- one', 5, 5, 1)).toBe('  - one');
    expect(runIndent('  - one', 7, 7, -1)).toBe('- one');
    expect(runIndent('- one\n- two', 0, 11, 1)).toBe('  - one\n  - two');
    expect(runIndent('  - one\n  - two', 0, 15, -1)).toBe('- one\n- two');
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

  it('keeps fresh list markers on Enter so typing 1. or - does not erase them', () => {
    const enter = (doc: string) => {
      const parent = document.createElement('div');
      document.body.appendChild(parent);
      const view = new EditorView({
        parent,
        state: EditorState.create({
          doc,
          selection: { anchor: doc.length },
          extensions: [markdown({ base: markdownLanguage, addKeymap: false })],
        }),
      });
      ensureSyntaxTree(view.state, doc.length, 1000);
      const handled = handleMarkdownEnter(view);
      const after = view.state.doc.toString();
      view.destroy();
      parent.remove();
      return { handled, after };
    };

    expect(enter('1.')).toEqual({ handled: true, after: '1. \n2. ' });
    expect(enter('1. ')).toEqual({ handled: true, after: '1. \n2. ' });
    expect(enter('-')).toEqual({ handled: true, after: '- \n- ' });
    expect(enter('- ')).toEqual({ handled: true, after: '- \n- ' });
    expect(enter('- item').after).toBe('- item\n- ');
    expect(enter('1. item').after).toBe('1. item\n2. ');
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
