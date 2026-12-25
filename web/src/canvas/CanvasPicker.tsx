import { useEffect, useMemo, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, Search } from 'lucide-react';
import { attachmentUrl } from '../lib/attachments';
import { collectVaultFiles } from '../lib/vaultTree';
import { displayEntryName } from '../lib/routes';
import { Modal } from '../components/Modal';

export interface CanvasPickerProps {
  vault: string;
  kind: 'note' | 'image';
  mode: 'modal' | 'anchored';
  anchor?: { x: number; y: number };
  /** Item hovered while dragging from the toolbar (anchored mode). */
  hoveredPath?: string | null;
  onPick: (path: string) => void;
  onClose: () => void;
}

function clampPosition(anchor: { x: number; y: number }): { left: number; top: number } {
  const width = 260;
  const height = 328;
  const maxLeft = Math.max(8, window.innerWidth - width - 8);
  const maxTop = Math.max(8, window.innerHeight - height - 8);
  return {
    left: Math.min(Math.max(8, anchor.x + 8), maxLeft),
    top: Math.min(Math.max(8, anchor.y + 8), maxTop),
  };
}

export function CanvasPicker({
  vault,
  kind,
  mode,
  anchor,
  hoveredPath = null,
  onPick,
  onClose,
}: CanvasPickerProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const title = kind === 'note' ? 'insert note' : 'insert picture';

  const filesQuery = useQuery({
    queryKey: ['all-notes', vault],
    queryFn: () => collectVaultFiles(vault),
    staleTime: 10_000,
    retry: false,
  });

  const entries = useMemo(() => {
    const all = filesQuery.data ?? [];
    const filtered = all.filter((entry) =>
      kind === 'note' ? entry.kind === 'note' : entry.kind === 'attachment',
    );
    return filtered.sort((a, b) =>
      displayEntryName(a).localeCompare(displayEntryName(b), undefined, {
        sensitivity: 'base',
      }),
    );
  }, [filesQuery.data, kind]);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return entries;
    return entries.filter((entry) => entry.path.toLowerCase().includes(needle));
  }, [entries, query]);

  const boundedIndex = Math.min(activeIndex, Math.max(results.length - 1, 0));

  useEffect(() => {
    if (mode !== 'anchored') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mode, onClose]);

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      if (results.length > 0) setActiveIndex((boundedIndex + 1) % results.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      if (results.length > 0) {
        setActiveIndex((boundedIndex - 1 + results.length) % results.length);
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      const picked = results[boundedIndex];
      if (picked) onPick(picked.path);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  }

  const anchoredStyle =
    mode === 'anchored' && anchor
      ? clampPosition(anchor)
      : undefined;

  const panel = (
    <div
      className={`topaz-canvas-picker${
        mode === 'anchored' ? ' topaz-canvas-picker-anchored' : ''
      }`}
      role={mode === 'anchored' ? 'dialog' : undefined}
      aria-label={mode === 'anchored' ? title : undefined}
      style={anchoredStyle}
    >
      <h2 id="canvas-picker-title" className="sr-only">
        {title}
      </h2>
      <div className="topaz-canvas-picker-search">
        <Search size={15} aria-hidden="true" className="flex-none text-muted" />
        <input
          type="text"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder={kind === 'note' ? 'search notes…' : 'search pictures…'}
          aria-label={kind === 'note' ? 'search notes' : 'search pictures'}
          autoComplete="off"
          spellCheck={false}
          autoFocus={mode === 'modal'}
          data-autofocus={mode === 'modal' ? '' : undefined}
          className="topaz-canvas-picker-input"
        />
      </div>
      <div
        className="topaz-scroll topaz-canvas-picker-list"
        role="listbox"
        aria-label={kind === 'note' ? 'notes' : 'pictures'}
      >
        {filesQuery.isPending ? (
          <p role="status" className="px-3 py-4 text-center text-[12px] text-muted">
            reading vault…
          </p>
        ) : filesQuery.isError ? (
          <p role="alert" className="px-3 py-4 text-center text-[12px] text-danger">
            couldn't load files
          </p>
        ) : results.length === 0 ? (
          <p className="px-3 py-4 text-center text-[12px] text-muted">
            {query.trim()
              ? kind === 'note'
                ? 'no matching notes'
                : 'no matching pictures'
              : kind === 'note'
                ? 'this vault has no notes yet'
                : 'this vault has no pictures yet'}
          </p>
        ) : (
          results.map((entry, index) => {
            const active =
              mode === 'anchored' && hoveredPath
                ? hoveredPath === entry.path
                : index === boundedIndex;
            const slash = entry.path.lastIndexOf('/');
            const folder = slash >= 0 ? entry.path.slice(0, slash) : '';
            return (
              <button
                key={entry.path}
                type="button"
                role="option"
                aria-selected={active}
                data-active={active ? 'true' : 'false'}
                data-canvas-pick-path={entry.path}
                className="topaz-canvas-picker-item"
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => onPick(entry.path)}
              >
                {kind === 'image' ? (
                  <img
                    className="topaz-canvas-picker-thumb"
                    src={attachmentUrl(vault, entry.path)}
                    alt=""
                    loading="lazy"
                  />
                ) : (
                  <FileText size={15} aria-hidden="true" className="flex-none text-muted" />
                )}
                <span className="min-w-0 flex-1 truncate">{displayEntryName(entry)}</span>
                {folder ? (
                  <span className="max-w-[45%] truncate text-[11px] text-muted">{folder}</span>
                ) : null}
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  if (mode === 'modal') {
    return <Modal onClose={onClose} labelledBy="canvas-picker-title">{panel}</Modal>;
  }
  return panel;
}
