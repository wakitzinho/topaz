import { useCallback, useEffect, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { FileText, Plus, X } from 'lucide-react';
import { ApiError, getNote, listVaults } from '../lib/api';
import type { SaveStatus, TextStats } from '../lib/format';
import { useCreateNote } from '../lib/hooks';
import { parseWorkspacePath, vaultRoute } from '../lib/routes';
import {
  LEFT_SIDEBAR_MAX,
  LEFT_SIDEBAR_MIN,
  useUiStore,
} from '../lib/store';
import type { Vault } from '../lib/types';
import { EmptyState } from './EmptyState';
import { GemMark } from './GemMark';
import { NoteEditor } from './NoteEditor';
import { Ribbon } from './Ribbon';
import { Sidebar } from './Sidebar';
import { StatusBar } from './StatusBar';

const RIBBON_WIDTH = 44;

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(max-width: 767px)').matches
      : false,
  );

  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)');
    const onChange = () => setIsMobile(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  return isMobile;
}

export function WorkspaceRoute() {
  const location = useLocation();
  const parsed = parseWorkspacePath(location.pathname);

  if (!parsed) {
    return (
      <div className="flex h-full items-center justify-center bg-app">
        <EmptyState
          title="page not found"
          description="this vault path doesn't look right."
          action={
            <a href="/" className="topaz-btn topaz-btn-primary">
              back to vaults
            </a>
          }
        />
      </div>
    );
  }

  return (
    <Workspace
      key={parsed.vault}
      vault={parsed.vault}
      notePath={parsed.notePath}
    />
  );
}

interface WorkspaceProps {
  vault: string;
  notePath: string | null;
}

function Workspace({ vault, notePath }: WorkspaceProps) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [mobileDrawer, setMobileDrawer] = useState<{
    notePath: string | null;
    open: boolean;
  }>({ notePath, open: false });
  const mobileSidebarOpen = mobileDrawer.open && mobileDrawer.notePath === notePath;
  const setMobileSidebarOpen = useCallback(
    (open: boolean) => {
      setMobileDrawer({ notePath, open });
    },
    [notePath],
  );
  const leftOpen = useUiStore((state) => state.left[vault]?.open ?? true);
  const leftWidth = useUiStore((state) => state.left[vault]?.width ?? 260);
  const toggleLeft = useUiStore((state) => state.toggleLeft);
  const setLeftWidth = useUiStore((state) => state.setLeftWidth);

  const sidebarOpen = isMobile ? mobileSidebarOpen : leftOpen;
  const [dragging, setDragging] = useState(false);

  const [status, setStatus] = useState<SaveStatus>('saved');
  const [stats, setStats] = useState<TextStats>({ words: 0, chars: 0 });

  const vaultsQuery = useQuery({
    queryKey: ['vaults'],
    queryFn: listVaults,
    retry: false,
  });

  const vaults = vaultsQuery.data?.vaults;
  const vaultList: Vault[] = vaults ?? [];
  const vaultKnown = !vaults || vaults.some((item) => item.name === vault);

  const noteQuery = useQuery({
    queryKey: ['note', vault, notePath],
    queryFn: () => getNote(vault, notePath ?? ''),
    enabled: Boolean(notePath) && vaultKnown,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const createNoteMutation = useCreateNote(vault);
  const mutateCreateNote = createNoteMutation.mutate;
  const creatingNote = createNoteMutation.isPending;

  useEffect(() => {
    const title = noteQuery.data?.title;
    document.title = title ? `${title} — topaz` : 'topaz';
    return () => {
      document.title = 'topaz';
    };
  }, [noteQuery.data?.title]);

  useEffect(() => {
    if (vaultsQuery.isPending) return;
    if (!vaultsQuery.isError && vaults && !vaults.some((item) => item.name === vault)) {
      navigate('/', { replace: true });
    }
  }, [navigate, vault, vaults, vaultsQuery.isError, vaultsQuery.isPending]);

  const createNote = useCallback(() => {
    if (creatingNote) return;
    mutateCreateNote();
  }, [creatingNote, mutateCreateNote]);

  const toggleSidebar = useCallback(() => {
    if (isMobile) {
      setMobileSidebarOpen(!mobileSidebarOpen);
    } else {
      toggleLeft(vault);
    }
  }, [isMobile, mobileSidebarOpen, setMobileSidebarOpen, toggleLeft, vault]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'n') {
        event.preventDefault();
        createNote();
      } else if (key === 'b') {
        event.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createNote, toggleSidebar]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging || isMobile) return;
    setLeftWidth(vault, event.clientX - RIBBON_WIDTH);
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(false);
  };

  const handleResizeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setLeftWidth(vault, leftWidth - 16);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setLeftWidth(vault, leftWidth + 16);
    }
  };

  if (vaultsQuery.data && !vaultKnown) {
    return (
      <div className="flex h-full items-center justify-center bg-app">
        <EmptyState
          title="vault not found"
          description={`there is no vault named “${vault}” in the vaults directory.`}
          action={
            <button
              type="button"
              className="topaz-btn topaz-btn-primary"
              onClick={() => navigate('/', { replace: true })}
            >
              back to vaults
            </button>
          }
        />
      </div>
    );
  }

  const createError = createNoteMutation.isError
    ? createNoteMutation.error instanceof Error
      ? createNoteMutation.error.message
      : 'could not create note'
    : null;

  const activeTitle =
    noteQuery.data?.title ??
    (notePath ? notePath.split('/').pop()?.replace(/\.md$/i, '') ?? notePath : null);

  const noteLoadError = noteQuery.error;
  const noteNotFound =
    noteLoadError instanceof ApiError && noteLoadError.status === 404;

  return (
    <div className="topaz-workspace flex h-full min-h-0 flex-col bg-app md:flex-row">
      <Ribbon sidebarOpen={sidebarOpen} onToggleSidebar={toggleSidebar} />

      {isMobile && mobileSidebarOpen ? (
        <button
          type="button"
          aria-label="close file sidebar"
          className="topaz-sidebar-backdrop"
          onClick={() => setMobileSidebarOpen(false)}
        />
      ) : null}

      <Sidebar
        vault={vault}
        vaults={vaultList}
        open={sidebarOpen}
        width={leftWidth}
        activePath={notePath}
        onCreateNote={createNote}
        creating={creatingNote}
        createError={createError}
      />

      {!isMobile && leftOpen ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="resize file sidebar"
          aria-valuemin={LEFT_SIDEBAR_MIN}
          aria-valuemax={LEFT_SIDEBAR_MAX}
          aria-valuenow={leftWidth}
          tabIndex={0}
          data-dragging={dragging ? 'true' : 'false'}
          className="topaz-resize-handle"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onKeyDown={handleResizeKeyDown}
        />
      ) : null}

      <div className="workspace-main flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1">
          <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-editor">
            <div
              role="tablist"
              aria-label="open tabs"
              className="topaz-scroll flex h-[38px] flex-none items-center gap-1 overflow-x-auto border-b border-hairline bg-editor px-2"
            >
              {notePath ? (
                <div
                  role="tab"
                  aria-selected="true"
                  className="topaz-tab group"
                  title={notePath}
                >
                  <FileText size={14} aria-hidden="true" className="flex-none text-muted" />
                  <span className="truncate">{activeTitle ?? 'note'}</span>
                  <button
                    type="button"
                    aria-label="close tab"
                    className="ml-1 inline-flex h-5 w-5 flex-none items-center justify-center rounded-[4px] text-muted opacity-0 transition-opacity duration-100 hover:bg-hover hover:text-primary focus-visible:opacity-100 group-hover:opacity-100 max-md:opacity-100"
                    onClick={() => navigate(vaultRoute(vault))}
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </div>
              ) : null}
            </div>

            <div className="min-h-0 flex-1 overflow-hidden">
              {!notePath ? (
                <EmptyState
                  title="nothing open"
                  description="pick a note from the tree, or start a new one."
                  action={
                    <button
                      type="button"
                      className="topaz-btn topaz-btn-primary"
                      onClick={createNote}
                      disabled={creatingNote}
                    >
                      <Plus size={15} aria-hidden="true" />
                      new note
                    </button>
                  }
                />
              ) : noteQuery.isPending ? (
                <div
                  role="status"
                  className="flex h-full items-center justify-center gap-2 text-[12px] text-muted"
                >
                  <GemMark size={20} />
                  loading note…
                </div>
              ) : noteQuery.isError ? (
                noteNotFound ? (
                  <EmptyState
                    title="note not found"
                    description="it may have been moved or deleted."
                    action={
                      <button
                        type="button"
                        className="topaz-btn topaz-btn-primary"
                        onClick={() => navigate(vaultRoute(vault))}
                      >
                        back to vault
                      </button>
                    }
                  />
                ) : (
                  <EmptyState
                    title="couldn't load note"
                    description="check the server connection and try again."
                    action={
                      <button
                        type="button"
                        className="topaz-btn topaz-btn-primary"
                        onClick={() => noteQuery.refetch()}
                      >
                        retry
                      </button>
                    }
                  />
                )
              ) : noteQuery.data && notePath ? (
                <NoteEditor
                  key={`${vault}\u0000${notePath}`}
                  vault={vault}
                  path={notePath}
                  initialNote={noteQuery.data}
                  onStatusChange={setStatus}
                  onStatsChange={setStats}
                />
              ) : (
                <EmptyState
                  title="nothing open"
                  description="pick a note from the tree, or start a new one."
                />
              )}
            </div>
          </main>
        </div>
        <StatusBar hasNote={Boolean(notePath) && Boolean(noteQuery.data)} status={status} stats={stats} />
      </div>
    </div>
  );
}
