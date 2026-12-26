import { useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, Image as ImageIcon, LayoutGrid, Search } from 'lucide-react';
import { searchVault } from '../lib/api';
import { displayEntryName } from '../lib/routes';
import { useDebouncedValue } from '../lib/hooks';
import type { FileEntry, SearchHit } from '../lib/types';
import { Modal } from './Modal';

interface VaultSearchDialogProps {
  vault: string;
  onClose: () => void;
  onSelect: (path: string) => void;
}

export function VaultSearchDialog({ vault, onClose, onSelect }: VaultSearchDialogProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const debounced = useDebouncedValue(query.trim(), 150);

  const searchQuery = useQuery({
    queryKey: ['search', vault, debounced],
    queryFn: () => searchVault(vault, debounced),
    enabled: debounced.length > 0,
    staleTime: 10_000,
    retry: false,
  });

  const results = useMemo<SearchHit[]>(() => {
    if (!debounced) return [];
    return searchQuery.data?.results ?? [];
  }, [debounced, searchQuery.data]);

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
    <Modal onClose={onClose} labelledBy="vault-search-title">
      <div className="topaz-switcher-panel">
        <h2 id="vault-search-title" className="sr-only">
          search vault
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
            placeholder="search file names and contents…"
            aria-label="search vault"
            autoComplete="off"
            spellCheck={false}
            data-autofocus
            className="h-full min-w-0 flex-1 border-0 bg-transparent text-[14px] text-primary outline-none placeholder:text-muted focus-visible:outline-none"
          />
        </div>

        <div className="topaz-scroll max-h-[380px] overflow-y-auto p-1.5" role="listbox" aria-label="search results">
          {!debounced ? (
            <p className="px-3 py-6 text-center text-[12px] text-muted">
              type a file name or a word from a note…
            </p>
          ) : searchQuery.isPending ? (
            <p role="status" className="px-3 py-6 text-center text-[12px] text-muted">
              searching…
            </p>
          ) : searchQuery.isError ? (
            <p role="alert" className="px-3 py-6 text-center text-[12px] text-danger">
              couldn't search the vault
            </p>
          ) : results.length === 0 ? (
            <p className="px-3 py-6 text-center text-[12px] text-muted">
              no matching notes
            </p>
          ) : (
            results.map((hit, index) => {
              const slash = hit.path.lastIndexOf('/');
              const folder = slash >= 0 ? hit.path.slice(0, slash) : '';
              const entry: FileEntry = {
                path: hit.path,
                name: hit.path.slice(slash + 1),
                kind: hit.path.toLowerCase().endsWith('.canvas')
                  ? 'canvas'
                  : hit.path.toLowerCase().endsWith('.md')
                    ? 'note'
                    : 'attachment',
              };
              return (
                <button
                  key={hit.path}
                  type="button"
                  role="option"
                  aria-selected={index === boundedIndex}
                  data-active={index === boundedIndex}
                  className="topaz-search-row"
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => onSelect(hit.path)}
                >
                  <span className="topaz-search-row-head">
                    {entry.kind === 'attachment' ? (
                      <ImageIcon size={15} aria-hidden="true" className="flex-none text-muted" />
                    ) : entry.kind === 'canvas' ? (
                      <LayoutGrid size={15} aria-hidden="true" className="flex-none text-muted" />
                    ) : (
                      <FileText size={15} aria-hidden="true" className="flex-none text-muted" />
                    )}
                    <span className="min-w-0 flex-1 truncate">
                      {displayEntryName(entry)}
                    </span>
                    {folder ? (
                      <span className="max-w-[45%] truncate text-[11px] text-muted">
                        {folder}
                      </span>
                    ) : null}
                  </span>
                  {hit.snippet ? (
                    <span className="topaz-search-snippet">{hit.snippet}</span>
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
