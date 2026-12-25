import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Palette, SquarePen, Trash2, Type } from 'lucide-react';
import { ColorPicker } from './ColorPicker';
import {
  CANVAS_FONT_SIZE_MAX,
  CANVAS_FONT_SIZE_MIN,
  CANVAS_FONT_SIZE_PRESETS,
  clampFontSize,
  nodeKind,
  resolveNodeFontSize,
} from './types';
import type { CanvasNode } from './types';

export interface ColorPopoverProps {
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  onCommit: () => void;
}

export function ColorPopover({ value, onChange, onCommit }: ColorPopoverProps) {
  return (
    <div
      className="topaz-canvas-color-popover"
      role="dialog"
      aria-label="card color"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <ColorPicker value={value} onChange={onChange} onCommit={onCommit} />
    </div>
  );
}

interface FontSizePopoverProps {
  value: number;
  onChange: (size: number) => void;
  onCommit: () => void;
}

export function FontSizePopover({ value, onChange, onCommit }: FontSizePopoverProps) {
  const [draft, setDraft] = useState(() => String(value));

  const commitDraft = (raw: string) => {
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) return;
    const next = clampFontSize(parsed);
    if (next !== value) onChange(next);
    onCommit();
  };

  return (
    <div
      className="topaz-canvas-font-popover"
      role="dialog"
      aria-label="card font size"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="topaz-canvas-font-presets" role="group" aria-label="font size presets">
        {CANVAS_FONT_SIZE_PRESETS.map((px) => (
          <button
            key={px}
            type="button"
            className="topaz-canvas-font-preset"
            aria-label={`${px}px`}
            aria-pressed={value === px}
            data-selected={value === px ? 'true' : 'false'}
            onClick={() => {
              setDraft(String(px));
              onChange(px);
              onCommit();
            }}
          >
            {px}
          </button>
        ))}
      </div>
      <div className="topaz-canvas-font-custom">
        <input
          type="number"
          min={CANVAS_FONT_SIZE_MIN}
          max={CANVAS_FONT_SIZE_MAX}
          step={1}
          value={draft}
          aria-label="font size in pixels"
          onChange={(event) => {
            const raw = event.target.value;
            setDraft(raw);
            const parsed = Number.parseFloat(raw);
            if (Number.isFinite(parsed)) onChange(clampFontSize(parsed));
          }}
          onBlur={(event) => commitDraft(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Enter') {
              event.preventDefault();
              commitDraft(event.currentTarget.value);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              commitDraft(event.currentTarget.value);
            }
          }}
        />
        <span>px</span>
      </div>
    </div>
  );
}

export interface CardToolbarProps {
  node: CanvasNode;
  left: number;
  top: number;
  onOpen?: () => void;
  onEdit?: () => void;
  onDelete: () => void;
  onChangeColor: (color: string | undefined) => void;
  onCommitColor: () => void;
  onChangeFontSize: (size: number) => void;
  onCommitFontSize: () => void;
}

/**
 * Floating toolbar shown above the selected card: palette, font size (text /
 * note cards), edit (text cards), open-in-tab (note / image cards) and delete.
 */
export function CardToolbar({
  node,
  left,
  top,
  onOpen,
  onEdit,
  onDelete,
  onChangeColor,
  onCommitColor,
  onChangeFontSize,
  onCommitFontSize,
}: CardToolbarProps) {
  const [openPopover, setOpenPopover] = useState<'color' | 'font' | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const kind = nodeKind(node);
  const showFontSize = kind === 'text' || kind === 'note';
  const fontSize = resolveNodeFontSize(node);

  useEffect(() => {
    if (!openPopover) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!toolbarRef.current?.contains(event.target as Node)) {
        setOpenPopover(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpenPopover(null);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [openPopover]);

  return (
    <div
      ref={toolbarRef}
      className="topaz-canvas-card-toolbar"
      role="toolbar"
      aria-label="card actions"
      style={{ left: `${left}px`, top: `${top}px` }}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className="topaz-canvas-toolbar-btn"
        aria-label="card color"
        aria-haspopup="dialog"
        aria-expanded={openPopover === 'color'}
        title="card color"
        onClick={() =>
          setOpenPopover((current) => (current === 'color' ? null : 'color'))
        }
      >
        <Palette size={16} aria-hidden="true" />
      </button>
      {showFontSize ? (
        <button
          type="button"
          className="topaz-canvas-toolbar-btn"
          aria-label="card font size"
          aria-haspopup="dialog"
          aria-expanded={openPopover === 'font'}
          title="card font size"
          onClick={() =>
            setOpenPopover((current) => (current === 'font' ? null : 'font'))
          }
        >
          <Type size={16} aria-hidden="true" />
        </button>
      ) : null}
      {onEdit ? (
        <button
          type="button"
          className="topaz-canvas-toolbar-btn"
          aria-label="edit card text"
          title="edit card text"
          onClick={onEdit}
        >
          <SquarePen size={16} aria-hidden="true" />
        </button>
      ) : null}
      {onOpen ? (
        <button
          type="button"
          className="topaz-canvas-toolbar-btn"
          aria-label="open in tab"
          title="open in tab"
          onClick={onOpen}
        >
          <ExternalLink size={16} aria-hidden="true" />
        </button>
      ) : null}
      <button
        type="button"
        className="topaz-canvas-toolbar-btn topaz-canvas-toolbar-btn-danger"
        aria-label="delete card"
        title="delete card"
        onClick={onDelete}
      >
        <Trash2 size={16} aria-hidden="true" />
      </button>
      {openPopover === 'color' ? (
        <ColorPopover
          value={node.color}
          onChange={onChangeColor}
          onCommit={onCommitColor}
        />
      ) : null}
      {openPopover === 'font' && showFontSize ? (
        <FontSizePopover
          value={fontSize}
          onChange={onChangeFontSize}
          onCommit={onCommitFontSize}
        />
      ) : null}
    </div>
  );
}
