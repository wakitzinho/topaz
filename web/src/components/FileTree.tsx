import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { listFiles } from '../lib/api';
import { displayEntryName, noteRoute } from '../lib/routes';
import type { FileEntry } from '../lib/types';
import { EmptyState } from './EmptyState';

interface FileTreeProps {
  vault: string;
  activePath: string | null;
  onCreateNote: () => void;
  creating: boolean;
}

export function FileTree({ vault, activePath, onCreateNote, creating }: FileTreeProps) {
  const rootQuery = useQuery({
    queryKey: ['files', vault, ''],
    queryFn: () => listFiles(vault, ''),
    retry: false,
  });

  if (rootQuery.isPending) {
    return (
      <div role="status" className="px-4 py-3 text-[12px] text-muted">
        loading files…
      </div>
    );
  }

  if (rootQuery.isError) {
    return (
      <EmptyState
        compact
        title="couldn't load files"
        description="check the server connection."
        action={
          <button
            type="button"
            className="topaz-btn topaz-btn-ghost"
            onClick={() => rootQuery.refetch()}
          >
            retry
          </button>
        }
      />
    );
  }

  const entries = rootQuery.data?.entries ?? [];

  if (entries.length === 0) {
    return (
      <EmptyState
        compact
        title="no notes yet"
        description="create your first markdown note."
        action={
          <button
            type="button"
            className="topaz-btn topaz-btn-primary"
            onClick={onCreateNote}
            disabled={creating}
          >
            new note
          </button>
        }
      />
    );
  }

  return (
    <TreeLevel
      vault={vault}
      entries={entries}
      depth={0}
      activePath={activePath}
    />
  );
}

interface TreeLevelProps {
  vault: string;
  entries: FileEntry[];
  depth: number;
  activePath: string | null;
}

function TreeLevel({ vault, entries, depth, activePath }: TreeLevelProps) {
  return (
    <ul
      role={depth === 0 ? 'tree' : 'group'}
      aria-label={depth === 0 ? 'files' : undefined}
      className="relative pb-1"
    >
      {depth > 0 ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-1 top-0 w-px bg-[var(--border-hairline)]"
          style={{ left: `${18 + (depth - 1) * 16}px` }}
        />
      ) : null}
      {entries.map((entry) => {
        if (entry.kind === 'folder') {
          return (
            <FolderRow
              key={entry.path}
              vault={vault}
              entry={entry}
              depth={depth}
              activePath={activePath}
            />
          );
        }
        return (
          <NoteRow
            key={entry.path}
            vault={vault}
            entry={entry}
            depth={depth}
            activePath={activePath}
          />
        );
      })}
    </ul>
  );
}

interface RowProps {
  vault: string;
  entry: FileEntry;
  depth: number;
  activePath: string | null;
}

function FolderRow({ vault, entry, depth, activePath }: RowProps) {
  const containsActive = Boolean(
    activePath && (activePath === entry.path || activePath.startsWith(`${entry.path}/`)),
  );
  const [open, setOpen] = useState(containsActive);
  const childQuery = useQuery({
    queryKey: ['files', vault, entry.path],
    queryFn: () => listFiles(vault, entry.path),
    enabled: open,
    retry: false,
  });

  return (
    <li role="none">
      <button
        type="button"
        role="treeitem"
        aria-expanded={open}
        aria-level={depth + 1}
        aria-selected={false}
        onClick={() => setOpen((value) => !value)}
        className="topaz-tree-row gap-1"
        style={{ paddingLeft: `${10 + depth * 16}px` }}
      >
        <ChevronRight
          size={14}
          aria-hidden="true"
          className={`flex-none text-muted transition-transform duration-150 ${
            open ? 'rotate-90' : ''
          }`}
        />
        <span className="truncate">{entry.name}</span>
      </button>

      {open ? (
        childQuery.isPending ? (
          <div
            role="status"
            className="py-1 text-[11px] text-muted"
            style={{ paddingLeft: `${28 + (depth + 1) * 16}px` }}
          >
            loading…
          </div>
        ) : childQuery.isError ? (
          <div
            role="alert"
            className="py-1 text-[11px] text-danger"
            style={{ paddingLeft: `${28 + (depth + 1) * 16}px` }}
          >
            couldn't load folder
          </div>
        ) : (childQuery.data?.entries.length ?? 0) === 0 ? (
          <div
            className="py-1 text-[11px] text-muted"
            style={{ paddingLeft: `${28 + (depth + 1) * 16}px` }}
          >
            empty folder
          </div>
        ) : (
          <TreeLevel
            vault={vault}
            entries={childQuery.data?.entries ?? []}
            depth={depth + 1}
            activePath={activePath}
          />
        )
      ) : null}
    </li>
  );
}

function NoteRow({ vault, entry, depth, activePath }: RowProps) {
  const navigate = useNavigate();
  const active = activePath === entry.path;

  return (
    <li role="none">
      <button
        type="button"
        role="treeitem"
        aria-level={depth + 1}
        aria-selected={active}
        onClick={() => navigate(noteRoute(vault, entry.path))}
        className="topaz-tree-row"
        style={{ paddingLeft: `${28 + depth * 16}px` }}
      >
        <span className="truncate">{displayEntryName(entry)}</span>
      </button>
    </li>
  );
}
