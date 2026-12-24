import { useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, Image as ImageIcon, Search } from 'lucide-react';
import { listFiles } from '../lib/api';
import { displayEntryName } from '../lib/routes';
import type { FileEntry } from '../lib/types';
import { Modal } from './Modal';

interface QuickSwitcherProps {
  vault: string;
  onClose: () => void;
  onSelect: (path: string) => void;
}

async function collectNotes(vault: string, dir = '', notes: FileEntry[] = []): Promise<FileEntry[]> {
  const response = await listFiles(vault, dir);
  for (const entry of response.entries) {
    if (entry.kind === 'note' || entry.kind === 'attachment') {
      notes.push(entry);
    } else if (entry.kind === 'folder') {
      await collectNotes(vault, entry.path, notes);
    }
  }
  return notes;
}

export function QuickSwitcher({ vault, onClose, onSelect }: QuickSwitcherProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const notesQuery = useQuery({
    queryKey: ['all-notes', vault],
    queryFn: () => collectNotes(vault),
    staleTime: 10_000,
    retry: false,
  });

  const results = useMemo(() => {
    const notes = [...(notesQuery.data ?? [])].sort((a, b) =>
      displayEntryName(a).localeCompare(displayEntryName(b), undefined, {
        sensitivity: 'base',
      }),
    );
    const needle = query.trim().toLowerCase();
    if (!needle) return notes;
    return notes.filter((note) => note.path.toLowerCase().includes(needle));
  }, [notesQuery.data, query]);

  const boundedIndex = Math.min(activeIndex, Math.max(results.length - 1, 0));

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (results.length > 0) setActiveIndex((boundedIndex + 1) % results.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length > 0) {
        setActiveIndex((boundedIndex - 1 + results.length) % results.length);
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const picked = results[boundedIndex];
      if (picked) onSelect(picked.path);
    }
  }

  return (
    <Modal onClose={onClose} labelledBy="quick-switcher-title">
      <div className="topaz-switcher-panel">
        <h2 id="quick-switcher-title" className="sr-only">
          go to file
        </h2>
        <div className="flex h-11 items-center gap-2.5 border-b border-hairline px-4">
          <Search size={16} aria-hidden="true" className="flex-none text-muted" />
          <input
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="type a file name…"
            aria-label="search notes"
            autoComplete="off"
            spellCheck={false}
            data-autofocus
            className="h-full min-w-0 flex-1 border-0 bg-transparent text-[14px] text-primary outline-none placeholder:text-muted focus-visible:outline-none"
          />
        </div>

        <div className="topaz-scroll max-h-[340px] overflow-y-auto p-1.5" role="listbox" aria-label="notes">
          {notesQuery.isPending ? (
            <p role="status" className="px-3 py-4 text-center text-[12px] text-muted">
              reading vault…
            </p>
          ) : notesQuery.isError ? (
            <p role="alert" className="px-3 py-4 text-center text-[12px] text-danger">
              couldn't load files
            </p>
          ) : results.length === 0 ? (
            <p className="px-3 py-4 text-center text-[12px] text-muted">
              {query.trim() ? 'no matching notes' : 'this vault has no notes yet'}
            </p>
          ) : (
            results.map((note, index) => {
              const slash = note.path.lastIndexOf('/');
              const folder = slash >= 0 ? note.path.slice(0, slash) : '';
              return (
                <button
                  key={note.path}
                  type="button"
                  role="option"
                  aria-selected={index === boundedIndex}
                  data-active={index === boundedIndex}
                  className="topaz-switcher-row"
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => onSelect(note.path)}
                >
                  {note.kind === 'attachment' ? (
                    <ImageIcon size={15} aria-hidden="true" className="flex-none text-muted" />
                  ) : (
                    <FileText size={15} aria-hidden="true" className="flex-none text-muted" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{displayEntryName(note)}</span>
                  {folder ? (
                    <span className="max-w-[45%] truncate text-[11px] text-muted">{folder}</span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}
