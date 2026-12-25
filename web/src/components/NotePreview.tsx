import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { resolveAttachmentSrc } from '../editor/livePreview';
import { isImagePath } from '../lib/attachments';
import { copyToClipboard } from '../lib/clipboard';
import { calloutCategory, parseMarkdownBlocks } from '../lib/markdownPreview';
import type { MarkdownBlock } from '../lib/markdownPreview';

export interface NotePreviewProps {
  source: string;
  vault?: string;
  /** Note path used to resolve relative image embeds; '' for vault-root links. */
  notePath?: string;
  /** Resolve a wikilink target to an actual vault path. */
  resolveLink?: (target: string) => string | null;
  /** Single-click on a link inside the preview. */
  onOpenNote?: (path: string) => void;
  className?: string;
}

interface InlineContext {
  vault?: string;
  notePath?: string;
  resolveLink?: (target: string) => string | null;
  onOpenNote?: (path: string) => void;
}

function resolveImageSrc(target: string, ctx: InlineContext): string {
  if (/^(https?:|data:|blob:)/i.test(target)) return target;
  if (!ctx.vault) return target;
  return resolveAttachmentSrc(ctx.vault, ctx.notePath ?? '', target);
}

const ESCAPE_RE = /^\\([\\`*_{}[\]()#+\-.!|~=])/;
const EMBED_RE = /^!\[\[([^\]\n]+)\]\]/;
const WIKILINK_RE = /^\[\[([^\]\n]+)\]\]/;
const IMAGE_RE = /^!\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/;
const LINK_RE = /^\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/;
const CODE_RE = /^(`+)([^`\n]+?)\1/;
const BOLD_RE = /^(\*\*|__)(?=\S)([\s\S]+?)\1/;
const STRIKE_RE = /^~~(?=\S)([\s\S]+?)~~/;
const HIGHLIGHT_RE = /^==(?=\S)([\s\S]+?)==/;
const ITALIC_RE = /^(\*|_)(?=\S)([^*_\n]+?)\1/;
const TAG_RE = /^#([\p{L}_][\p{L}\p{N}_\-/]*)/u;
const AUTOLINK_RE = /^https?:\/\/[^\s<>()]+/;
const SPECIAL_CHARS = new Set([
  '\\', '!', '[', '`', '*', '_', '~', '=', '#', 'h', 'H',
]);

function splitWikilink(inner: string): {
  target: string;
  alias: string | null;
  heading: string | null;
} {
  const pipe = inner.indexOf('|');
  const targetPart = pipe === -1 ? inner : inner.slice(0, pipe);
  const alias = pipe === -1 ? null : inner.slice(pipe + 1);
  const hash = targetPart.indexOf('#');
  const target = hash === -1 ? targetPart : targetPart.slice(0, hash);
  const heading = hash === -1 ? null : targetPart.slice(hash + 1);
  return { target: target.trim(), alias, heading: heading?.trim() ?? null };
}

function renderWikilink(
  inner: string,
  key: string,
  ctx: InlineContext,
): ReactNode {
  const { target, alias, heading } = splitWikilink(inner);
  if (isImagePath(target)) {
    const resolved = ctx.resolveLink?.(target) ?? target;
    // Wikilink embeds name vault paths, not note-relative ones.
    const src = ctx.vault
      ? resolveAttachmentSrc(ctx.vault, '', resolved)
      : resolved;
    return (
      <img
        key={key}
        className="topaz-md-image"
        src={src}
        alt={alias ?? target.split('/').pop() ?? target}
        loading="lazy"
        draggable={false}
      />
    );
  }
  const resolved = target ? ctx.resolveLink?.(target) ?? null : null;
  const displayBase = target.replace(/\.md$/i, '');
  const label = alias || (heading ? `${displayBase} › ${heading}` : displayBase) || inner;
  if (resolved && ctx.onOpenNote) {
    return (
      <button
        key={key}
        type="button"
        className="topaz-md-wikilink"
        data-canvas-link="true"
        onClick={(event) => {
          event.stopPropagation();
          ctx.onOpenNote?.(resolved);
        }}
      >
        {label}
      </button>
    );
  }
  return (
    <span key={key} className="topaz-md-wikilink topaz-md-wikilink-unresolved" data-canvas-link="true">
      {label}
    </span>
  );
}

function renderMarkdownLink(
  label: string,
  url: string,
  key: string,
  ctx: InlineContext,
): ReactNode {
  if (/^(https?:|mailto:)/i.test(url)) {
    return (
      <a
        key={key}
        className="topaz-md-link"
        data-canvas-link="true"
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => event.stopPropagation()}
      >
        {label}
      </a>
    );
  }
  if (url.startsWith('#')) {
    return (
      <span key={key} className="topaz-md-link">
        {label}
      </span>
    );
  }
  const resolved = ctx.resolveLink?.(url) ?? null;
  if (resolved && ctx.onOpenNote) {
    return (
      <button
        key={key}
        type="button"
        className="topaz-md-link"
        data-canvas-link="true"
        onClick={(event) => {
          event.stopPropagation();
          ctx.onOpenNote?.(resolved);
        }}
      >
        {label}
      </button>
    );
  }
  return (
    <span key={key} className="topaz-md-link topaz-md-link-unresolved">
      {label}
    </span>
  );
}

function renderInline(text: string, keyPrefix: string, ctx: InlineContext): ReactNode[] {
  const out: ReactNode[] = [];
  let index = 0;
  let seq = 0;
  let buffer = '';
  const nextKey = () => `${keyPrefix}-${seq++}`;
  const flush = () => {
    if (buffer) {
      out.push(buffer);
      buffer = '';
    }
  };

  while (index < text.length) {
    const rest = text.slice(index);
    const previous = index > 0 ? text[index - 1] : '';
    let match: RegExpExecArray | null;

    if ((match = ESCAPE_RE.exec(rest))) {
      buffer += match[1];
      index += match[0].length;
      continue;
    }
    if ((match = EMBED_RE.exec(rest))) {
      flush();
      out.push(renderWikilink(match[1], nextKey(), ctx));
      index += match[0].length;
      continue;
    }
    if ((match = WIKILINK_RE.exec(rest))) {
      flush();
      out.push(renderWikilink(match[1], nextKey(), ctx));
      index += match[0].length;
      continue;
    }
    if ((match = IMAGE_RE.exec(rest))) {
      flush();
      const alt = match[1];
      const url = match[2];
      if (isImagePath(url) || !/^https?:/i.test(url)) {
        out.push(
          <img
            key={nextKey()}
            className="topaz-md-image"
            src={resolveImageSrc(url, ctx)}
            alt={alt}
            loading="lazy"
            draggable={false}
          />,
        );
      } else {
        out.push(
          <img
            key={nextKey()}
            className="topaz-md-image"
            src={url}
            alt={alt}
            loading="lazy"
            draggable={false}
          />,
        );
      }
      index += match[0].length;
      continue;
    }
    if ((match = LINK_RE.exec(rest))) {
      flush();
      out.push(renderMarkdownLink(match[1], match[2], nextKey(), ctx));
      index += match[0].length;
      continue;
    }
    if ((match = CODE_RE.exec(rest))) {
      flush();
      out.push(
        <code key={nextKey()} className="topaz-md-inline-code">
          {match[2]}
        </code>,
      );
      index += match[0].length;
      continue;
    }
    if ((match = BOLD_RE.exec(rest))) {
      flush();
      out.push(
        <strong key={nextKey()}>
          {renderInline(match[2], `${keyPrefix}-s${seq}`, ctx)}
        </strong>,
      );
      index += match[0].length;
      continue;
    }
    if ((match = STRIKE_RE.exec(rest))) {
      flush();
      out.push(
        <s key={nextKey()}>{renderInline(match[1], `${keyPrefix}-d${seq}`, ctx)}</s>,
      );
      index += match[0].length;
      continue;
    }
    if ((match = HIGHLIGHT_RE.exec(rest))) {
      flush();
      out.push(
        <mark key={nextKey()} className="topaz-md-highlight">
          {renderInline(match[1], `${keyPrefix}-m${seq}`, ctx)}
        </mark>,
      );
      index += match[0].length;
      continue;
    }
    if ((match = ITALIC_RE.exec(rest))) {
      flush();
      out.push(
        <em key={nextKey()}>{renderInline(match[2], `${keyPrefix}-i${seq}`, ctx)}</em>,
      );
      index += match[0].length;
      continue;
    }
    if ((match = TAG_RE.exec(rest)) && (index === 0 || /[\s(]/.test(previous))) {
      flush();
      out.push(
        <span key={nextKey()} className="topaz-md-tag">
          #{match[1]}
        </span>,
      );
      index += match[0].length;
      continue;
    }
    if ((match = AUTOLINK_RE.exec(rest))) {
      flush();
      const url = match[0];
      out.push(
        <a
          key={nextKey()}
          className="topaz-md-link"
          data-canvas-link="true"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => event.stopPropagation()}
        >
          {url}
        </a>,
      );
      index += url.length;
      continue;
    }

    const char = text[index];
    if (SPECIAL_CHARS.has(char)) {
      // Unmatched marker: consume literally so we always make progress.
      buffer += char;
      index += 1;
    } else {
      let end = index + 1;
      while (end < text.length && !SPECIAL_CHARS.has(text[end])) end += 1;
      buffer += text.slice(index, end);
      index = end;
    }
  }
  flush();
  return out;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const handleCopy = async () => {
    const ok = await copyToClipboard(code);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="topaz-md-code-block">
      <button
        type="button"
        className={`topaz-md-code-copy${copied ? ' is-copied' : ''}`}
        onClick={() => void handleCopy()}
        aria-label={copied ? 'code copied' : 'copy code'}
        title={copied ? 'copied' : 'copy code'}
      >
        {copied ? (
          <Check size={15} strokeWidth={1.5} aria-hidden="true" />
        ) : (
          <Copy size={15} strokeWidth={1.5} aria-hidden="true" />
        )}
      </button>
      <pre className="topaz-md-code" data-lang={lang || undefined}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderBlocks(blocks: MarkdownBlock[], ctx: InlineContext, keyPrefix = 'b'): ReactNode[] {
  return blocks.map((block, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (block.kind) {
      case 'heading': {
        const children = renderInline(block.text, `${key}-h`, ctx);
        switch (block.level) {
          case 1:
            return <h1 key={key} className="topaz-md-heading">{children}</h1>;
          case 2:
            return <h2 key={key} className="topaz-md-heading">{children}</h2>;
          case 3:
            return <h3 key={key} className="topaz-md-heading">{children}</h3>;
          case 4:
            return <h4 key={key} className="topaz-md-heading">{children}</h4>;
          case 5:
            return <h5 key={key} className="topaz-md-heading">{children}</h5>;
          default:
            return <h6 key={key} className="topaz-md-heading">{children}</h6>;
        }
      }
      case 'paragraph':
        return <p key={key}>{renderInline(block.text, `${key}-p`, ctx)}</p>;
      case 'code':
        return <CodeBlock key={key} lang={block.lang} code={block.code} />;
      case 'quote':
        return (
          <blockquote key={key} className="topaz-md-quote">
            {block.lines.map((line, lineIndex) => (
              <p key={lineIndex}>{renderInline(line, `${key}-q${lineIndex}`, ctx)}</p>
            ))}
          </blockquote>
        );
      case 'callout':
        return (
          <div
            key={key}
            className={`topaz-md-callout topaz-md-callout-${calloutCategory(block.type)}`}
            data-callout={block.type}
          >
            <div className="topaz-md-callout-title">
              {renderInline(block.title, `${key}-ct`, ctx)}
            </div>
            {block.body.trim() ? (
              <div className="topaz-md-callout-body">
                {renderBlocks(parseMarkdownBlocks(block.body), ctx, `${key}-cb`)}
              </div>
            ) : null}
          </div>
        );
      case 'list': {
        const items = block.items.map((item, itemIndex) => (
          <li
            key={itemIndex}
            style={{
              marginLeft: item.depth > 0 ? `${item.depth * 12}px` : undefined,
              listStyleType:
                !block.ordered && item.depth % 2 === 1 ? 'circle' : undefined,
            }}
            className={item.checked === undefined ? undefined : 'topaz-md-task'}
          >
            {item.checked === undefined ? null : (
              <span
                className="topaz-md-check"
                data-checked={item.checked ? 'true' : 'false'}
                aria-hidden="true"
              />
            )}
            {renderInline(item.text, `${key}-li${itemIndex}`, ctx)}
          </li>
        ));
        return block.ordered ? (
          <ol key={key} className="topaz-md-list">
            {items}
          </ol>
        ) : (
          <ul key={key} className="topaz-md-list">
            {items}
          </ul>
        );
      }
      case 'hr':
        return <hr key={key} className="topaz-md-hr" />;
      case 'table':
        return (
          <table key={key} className="topaz-md-table">
            <thead>
              <tr>
                {block.header.map((cell, cellIndex) => (
                  <th
                    key={cellIndex}
                    style={{ textAlign: block.alignments[cellIndex] ?? 'left' }}
                  >
                    {renderInline(cell, `${key}-th${cellIndex}`, ctx)}
                  </th>
                ))}
              </tr>
            </thead>
            {block.rows.length > 0 ? (
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, cellIndex) => (
                      <td
                        key={cellIndex}
                        style={{ textAlign: block.alignments[cellIndex] ?? 'left' }}
                      >
                        {renderInline(cell, `${key}-td${rowIndex}-${cellIndex}`, ctx)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ) : null}
          </table>
        );
    }
  });
}

/**
 * Read-only markdown preview used by canvas text cards and note cards.
 * Rendering is plain React elements (no HTML injection), with clickable
 * wikilinks/markdown links and resolved image embeds.
 */
export function NotePreview({
  source,
  vault,
  notePath,
  resolveLink,
  onOpenNote,
  className,
}: NotePreviewProps) {
  const blocks = useMemo(() => parseMarkdownBlocks(source), [source]);
  const ctx: InlineContext = { vault, notePath, resolveLink, onOpenNote };
  return (
    <div className={`topaz-md-preview${className ? ` ${className}` : ''}`}>
      {renderBlocks(blocks, ctx)}
    </div>
  );
}
