import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { Compartment, EditorState } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightSpecialChars,
  keymap,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { tags } from '@lezer/highlight';
import { livePreview } from './livePreview';

// Heading sizes scale with --font-size-content (16px default: 28/22/18/16).
const topazHighlight = HighlightStyle.define([
  {
    tag: tags.heading1,
    fontSize: 'calc(var(--font-size-content, 16px) * 1.75)',
    fontWeight: '600',
    lineHeight: '1.25',
    letterSpacing: '-0.01em',
    color: 'var(--text-primary)',
  },
  {
    tag: tags.heading2,
    fontSize: 'calc(var(--font-size-content, 16px) * 1.375)',
    fontWeight: '600',
    lineHeight: '1.3',
    letterSpacing: '-0.01em',
    color: 'var(--text-primary)',
  },
  {
    tag: tags.heading3,
    fontSize: 'calc(var(--font-size-content, 16px) * 1.125)',
    fontWeight: '600',
    lineHeight: '1.35',
    letterSpacing: '-0.01em',
    color: 'var(--text-primary)',
  },
  {
    tag: [tags.heading4, tags.heading5, tags.heading6],
    fontSize: 'var(--font-size-content, 16px)',
    fontWeight: '600',
    lineHeight: '1.4',
    letterSpacing: '-0.01em',
    color: 'var(--text-primary)',
  },
  { tag: tags.strong, fontWeight: '600', color: 'var(--text-primary)' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  {
    tag: tags.strikethrough,
    textDecoration: 'line-through',
    color: 'var(--text-secondary)',
  },
  {
    tag: tags.monospace,
    fontFamily: 'var(--font-mono)',
    fontSize: 'calc(var(--font-size-content, 16px) * 0.8125)',
    color: 'var(--text-primary)',
  },
  { tag: tags.quote, color: 'var(--text-secondary)' },
  {
    tag: tags.link,
    color: 'var(--accent)',
    textDecoration: 'underline',
    textUnderlineOffset: '2px',
  },
  { tag: tags.url, color: 'var(--text-muted)' },
  { tag: tags.meta, color: 'var(--text-muted)' },
  { tag: tags.processingInstruction, color: 'var(--text-muted)' },
  { tag: tags.escape, color: 'var(--accent)' },
  { tag: tags.list, color: 'var(--text-secondary)' },
  { tag: tags.contentSeparator, color: 'var(--border-strong)' },
]);

const topazTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      backgroundColor: 'var(--bg-editor)',
      color: 'var(--text-primary)',
    },
    '&.cm-focused': {
      outline: 'none',
    },
    '.cm-scroller': {
      fontFamily: 'var(--font-content)',
    },
    '.cm-content': {
      caretColor: 'var(--accent)',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: 'var(--accent)',
    },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
      backgroundColor: 'var(--accent-soft)',
    },
  },
  { dark: true },
);

interface UseCodeMirrorOptions {
  initialDoc: string;
  onChange: (doc: string) => void;
  spellcheck?: boolean;
  /** Resolve image/attachment targets to loadable URLs. */
  resolveImageSrc?: (target: string) => string | undefined;
  /** Resolve a `#tag` (without `#`) to its color group color, if any. */
  resolveTagColor?: (tag: string) => string | undefined;
}

export interface CodeMirrorController {
  containerRef: RefObject<HTMLDivElement | null>;
  setContent: (content: string) => void;
  getContent: () => string;
  focus: () => void;
}

export function useCodeMirror(options: UseCodeMirrorOptions): CodeMirrorController {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const initialDocRef = useRef(options.initialDoc);
  const onChangeRef = useRef(options.onChange);
  const resolveImageSrcRef = useRef(options.resolveImageSrc);
  const resolveTagColorRef = useRef(options.resolveTagColor);
  // Captured at editor creation; the parent remounts the editor (key change)
  // when the spellcheck setting toggles, so this never needs to reconfigure.
  const spellcheckRef = useRef(options.spellcheck);
  const suppressChangeRef = useRef(false);
  const livePreviewCompartmentRef = useRef(new Compartment());

  useEffect(() => {
    onChangeRef.current = options.onChange;
  }, [options.onChange]);

  useEffect(() => {
    resolveImageSrcRef.current = options.resolveImageSrc;
  }, [options.resolveImageSrc]);

  useEffect(() => {
    resolveTagColorRef.current = options.resolveTagColor;
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: livePreviewCompartmentRef.current.reconfigure(
        livePreview({
          resolveImageSrc: (target) => resolveImageSrcRef.current?.(target),
          resolveTagColor: (tag) => resolveTagColorRef.current?.(tag),
        }),
      ),
    });
  }, [options.resolveTagColor]);

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const state = EditorState.create({
      doc: initialDocRef.current,
      extensions: [
        history(),
        drawSelection(),
        dropCursor(),
        EditorView.lineWrapping,
        highlightSpecialChars(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        // GFM base so tables, task lists and strikethrough parse as such.
        markdown({ base: markdownLanguage }),
        livePreviewCompartmentRef.current.of(
          livePreview({
            resolveImageSrc: (target) => resolveImageSrcRef.current?.(target),
            resolveTagColor: (tag) => resolveTagColorRef.current?.(tag),
          }),
        ),
        syntaxHighlighting(topazHighlight),
        topazTheme,
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !suppressChangeRef.current) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
        EditorView.contentAttributes.of({
          'aria-label': 'markdown editor',
          spellcheck: spellcheckRef.current === false ? 'false' : 'true',
        }),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
      ],
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  const setContent = useCallback((content: string) => {
    const view = viewRef.current;
    if (!view) return;
    if (view.state.doc.toString() === content) return;
    suppressChangeRef.current = true;
    try {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: content },
      });
    } finally {
      suppressChangeRef.current = false;
    }
  }, []);

  const getContent = useCallback(() => {
    return viewRef.current?.state.doc.toString() ?? initialDocRef.current;
  }, []);

  const focus = useCallback(() => {
    viewRef.current?.focus();
  }, []);

  return { containerRef, setContent, getContent, focus };
}
