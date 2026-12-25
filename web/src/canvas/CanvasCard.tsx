import { useEffect, useRef, useState } from 'react';
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileWarning } from 'lucide-react';
import { getNote } from '../lib/api';
import { attachmentUrl } from '../lib/attachments';
import { fileName, noteTitleFromPath } from '../lib/routes';
import { NotePreview } from '../components/NotePreview';
import { resolveCanvasColor } from './colors';
import type { ResizeDirection } from './geometry';
import { CANVAS_SIDES, nodeKind, resolveNodeFontSize, textCardLabel } from './types';
import type { CanvasNode, CanvasSide } from './types';

export interface CanvasCardProps {
  vault: string;
  node: CanvasNode;
  selected: boolean;
  editing: boolean;
  connecting: boolean;
  connectTargetSide: CanvasSide | null;
  resolveLink: (target: string) => string | null;
  onOpenNote: (path: string) => void;
  onSelect: () => void;
  onStartMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onStartResize: (
    direction: ResizeDirection,
    event: ReactPointerEvent<HTMLDivElement>,
  ) => void;
  onStartConnect: (side: CanvasSide, event: ReactPointerEvent<HTMLElement>) => void;
  /** Keyboard activation of a connector dot: connect to the nearest card that way. */
  onKeyboardConnect: (side: CanvasSide) => void;
  onStartEdit: () => void;
  onChangeText: (text: string) => void;
  onCommitEdit: () => void;
  onNudge: (key: string, shift: boolean) => void;
  /** Reports an image's natural dimensions once it loads. */
  onNaturalSize: (nodeId: string, width: number, height: number) => void;
}

const RESIZE_HANDLES: ResizeDirection[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

function BrokenFileContent({ file }: { file: string }) {
  return (
    <div className="topaz-canvas-broken-content">
      <FileWarning size={16} aria-hidden="true" className="flex-none" />
      <span className="min-w-0 truncate">missing: {file || 'file'}</span>
    </div>
  );
}

function TextCardEditor({
  value,
  onChange,
  onCommit,
}: {
  value: string;
  onChange: (text: string) => void;
  onCommit: () => void;
}) {
  const doneRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.focus();
    const end = element.value.length;
    element.setSelectionRange(end, end);
  }, []);

  const commit = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCommit();
  };

  return (
    <textarea
      ref={textareaRef}
      className="topaz-canvas-text-editor"
      aria-label="edit text card"
      value={value}
      spellCheck
      onChange={(event) => onChange(event.target.value)}
      onBlur={commit}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape' || ((event.metaKey || event.ctrlKey) && event.key === 'Enter')) {
          event.preventDefault();
          commit();
        }
      }}
    />
  );
}

function placeholderLabel(node: CanvasNode): string {
  if (typeof node.label === 'string' && node.label.trim()) return node.label;
  if (typeof node.url === 'string' && node.url.trim()) return node.url;
  return node.type;
}

export function CanvasCard({
  vault,
  node,
  selected,
  editing,
  connecting,
  connectTargetSide,
  resolveLink,
  onOpenNote,
  onSelect,
  onStartMove,
  onStartResize,
  onStartConnect,
  onKeyboardConnect,
  onStartEdit,
  onChangeText,
  onCommitEdit,
  onNudge,
  onNaturalSize,
}: CanvasCardProps) {
  const kind = nodeKind(node);
  const placeholder = kind === 'placeholder';
  const file = node.file ?? '';
  const [failedFile, setFailedFile] = useState<string | null>(null);
  const imageFailed = failedFile === file && file.length > 0;

  const noteQuery = useQuery({
    queryKey: ['note', vault, file],
    queryFn: () => getNote(vault, file),
    enabled: kind === 'note' && file.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 15_000,
  });

  const broken =
    (kind === 'note' && (file.length === 0 || noteQuery.isError)) ||
    (kind === 'image' && (file.length === 0 || imageFailed));
  const resolvedColor = broken
    ? null
    : resolveCanvasColor(typeof node.color === 'string' ? node.color : undefined);

  let label: string;
  if (kind === 'text') {
    label = textCardLabel(node.text);
  } else if (kind === 'note') {
    label = broken ? fileName(file) : (noteQuery.data?.title ?? noteTitleFromPath(file));
  } else if (kind === 'image') {
    label = fileName(file) || 'image';
  } else {
    label = node.type;
  }

  const fontSize = resolveNodeFontSize(node);
  const style = {
    left: `${node.x}px`,
    top: `${node.y}px`,
    width: `${node.width}px`,
    height: `${node.height}px`,
    ...(kind === 'text' || kind === 'note'
      ? { '--card-font-size': `${fontSize}px` }
      : {}),
    ...(resolvedColor ? { '--card-color': resolvedColor } : {}),
  } as CSSProperties;

  let body: ReactNode;
  if (kind === 'text') {
    body = editing ? (
      <TextCardEditor
        value={node.text ?? ''}
        onChange={onChangeText}
        onCommit={onCommitEdit}
      />
    ) : (
      <div className="topaz-canvas-card-body topaz-canvas-text-body">
        <NotePreview
          source={node.text ?? ''}
          vault={vault}
          notePath=""
          resolveLink={resolveLink}
          onOpenNote={onOpenNote}
        />
      </div>
    );
  } else if (kind === 'note') {
    if (broken) {
      body = <BrokenFileContent file={file} />;
    } else if (noteQuery.isPending) {
      body = (
        <div className="topaz-canvas-card-body topaz-canvas-loading" role="status">
          loading…
        </div>
      );
    } else if (noteQuery.data) {
      body = (
        <div className="topaz-canvas-card-body topaz-canvas-note-body">
          <NotePreview
            source={noteQuery.data.content}
            vault={vault}
            notePath={file}
            resolveLink={resolveLink}
            onOpenNote={onOpenNote}
          />
        </div>
      );
    } else {
      body = <BrokenFileContent file={file} />;
    }
  } else if (kind === 'image') {
    body =
      broken || !file ? (
        <BrokenFileContent file={file} />
      ) : (
        <div className="topaz-canvas-card-body topaz-canvas-image-body">
          <img
            className="topaz-canvas-card-image"
            src={attachmentUrl(vault, file)}
            alt={fileName(file)}
            draggable={false}
            loading="lazy"
            onLoad={(event) => {
              const image = event.currentTarget;
              if (image.naturalWidth > 0 && image.naturalHeight > 0) {
                onNaturalSize(node.id, image.naturalWidth, image.naturalHeight);
              }
            }}
            onError={() => setFailedFile(file)}
          />
        </div>
      );
  } else {
    body = (
      <div className="topaz-canvas-placeholder-content">
        <span className="topaz-canvas-placeholder-type">{node.type}</span>
        <span className="topaz-canvas-placeholder-text">{placeholderLabel(node)}</span>
      </div>
    );
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (placeholder || event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (
      target.closest(
        '[data-resize], [data-connector], [data-canvas-link], a, button, input, textarea',
      )
    ) {
      return;
    }
    onSelect();
    if (editing) return;
    onStartMove(event);
  };

  const handleDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (placeholder || editing) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-canvas-link], a, button, input, textarea')) return;
    event.stopPropagation();
    if (kind === 'text') {
      onStartEdit();
    } else if ((kind === 'note' || kind === 'image') && file) {
      onOpenNote(file);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (placeholder || editing) return;
    if (
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight' ||
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown'
    ) {
      event.preventDefault();
      event.stopPropagation();
      onNudge(event.key, event.shiftKey);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (kind === 'text') onStartEdit();
      else if ((kind === 'note' || kind === 'image') && file) onOpenNote(file);
    }
  };

  return (
    <div
      className="topaz-canvas-card"
      data-node-id={node.id}
      data-node-type={node.type}
      data-kind={kind}
      data-selected={selected ? 'true' : 'false'}
      data-editing={editing ? 'true' : 'false'}
      data-colored={resolvedColor ? 'true' : 'false'}
      data-broken={broken ? 'true' : 'false'}
      data-connecting={connecting ? 'true' : 'false'}
      data-connect-target={connectTargetSide ? 'true' : undefined}
      data-font-size={kind === 'text' || kind === 'note' ? fontSize : undefined}
      role={placeholder ? undefined : 'group'}
      aria-label={placeholder ? undefined : `card: ${label}`}
      tabIndex={placeholder ? undefined : 0}
      style={style}
      onPointerDown={handlePointerDown}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
    >
      {!placeholder ? (
        <div className="topaz-canvas-card-label" aria-hidden="true">
          {label}
        </div>
      ) : null}
      {body}
      {!placeholder
        ? CANVAS_SIDES.map((side) => (
            <button
              key={side}
              type="button"
              className="topaz-canvas-connector"
              data-connector={side}
              data-side={side}
              data-target={connectTargetSide === side ? 'true' : 'false'}
              aria-label={`connect from ${side}`}
              title={`drag to connect from ${side} (or press Enter to connect to the nearest card)`}
              onPointerDown={(event) => {
                event.stopPropagation();
                event.preventDefault();
                onStartConnect(side, event);
              }}
              onClick={(event) => {
                event.stopPropagation();
                // Keyboard activation (Enter/Space) reports detail 0; a mouse
                // click after a connector drag has detail >= 1.
                if (event.detail === 0) onKeyboardConnect(side);
              }}
            />
          ))
        : null}
      {!placeholder
        ? RESIZE_HANDLES.map((direction) => (
            <div
              key={direction}
              className={`topaz-canvas-resize topaz-canvas-resize-${direction}`}
              data-resize={direction}
              aria-hidden="true"
              onPointerDown={(event) => {
                event.stopPropagation();
                onStartResize(direction, event);
              }}
            />
          ))
        : null}
    </div>
  );
}
