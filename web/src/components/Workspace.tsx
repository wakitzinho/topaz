import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Ellipsis,
  Home,
  LogOut,
  PanelLeft,
  PenLine,
  Plus,
  Search,
  SquarePen,
  X,
} from 'lucide-react';
import { ApiError, getNote, listVaults } from '../lib/api';
import { formatWords, saveStatusLabel } from '../lib/format';
import type { SaveStatus, TextStats } from '../lib/format';
import { useCreateNote, useLogout } from '../lib/hooks';
import { noteRoute, parseWorkspacePath, vaultRoute } from '../lib/routes';
import {
  LEFT_SIDEBAR_MAX,
  LEFT_SIDEBAR_MIN,
  useUiStore,
} from '../lib/store';
import type { Vault } from '../lib/types';
import { EmptyState } from './EmptyState';
import { NoteEditor } from './NoteEditor';
import { QuickSwitcher } from './QuickSwitcher';
import { Sidebar } from './Sidebar';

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
  const location = useLocation();
  const isMobile = useIsMobile();
  const logoutMutation = useLogout();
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
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const menuOpen = menuPath === location.pathname;
  const menuRef = useRef<HTMLDivElement>(null);

  const [status, setStatus] = useState<SaveStatus>('saved');
  const [stats, setStats] = useState<TextStats>({ words: 0, chars: 0 });

  const entriesRef = useRef([{ key: location.key, path: location.pathname }]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [historyLength, setHistoryLength] = useState(1);

  useEffect(() => {
    const entries = entriesRef.current;
    if (entries[historyIndex]?.key === location.key) return;
    if (entries[historyIndex - 1]?.key === location.key) {
      setHistoryIndex(historyIndex - 1);
      return;
    }
    if (entries[historyIndex + 1]?.key === location.key) {
      setHistoryIndex(historyIndex + 1);
      return;
    }
    entries.splice(historyIndex + 1);
    entries.push({ key: location.key, path: location.pathname });
    setHistoryIndex(entries.length - 1);
    setHistoryLength(entries.length);
  }, [historyIndex, location.key, location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuPath(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuPath(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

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

  const goBack = useCallback(() => {
    if (historyIndex > 0) navigate(-1);
  }, [historyIndex, navigate]);

  const goForward = useCallback(() => {
    if (historyIndex < historyLength - 1) navigate(1);
  }, [historyIndex, historyLength, navigate]);

  const closeTab = useCallback(() => {
    if (!notePath) return;
    navigate(vaultRoute(vault));
  }, [navigate, notePath, vault]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.altKey && event.key === 'ArrowLeft') {
        if (historyIndex > 0) {
          event.preventDefault();
          goBack();
        }
        return;
      }
      if (event.altKey && event.key === 'ArrowRight') {
        if (historyIndex < historyLength - 1) {
          event.preventDefault();
          goForward();
        }
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'n') {
        event.preventDefault();
        createNote();
      } else if (key === 'b') {
        event.preventDefault();
        toggleSidebar();
      } else if (key === 'o' || key === 'p') {
        event.preventDefault();
        setSwitcherOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createNote, goBack, goForward, historyIndex, historyLength, toggleSidebar]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging || isMobile) return;
    setLeftWidth(vault, event.clientX);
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
  const hasNote = Boolean(notePath) && Boolean(noteQuery.data);
  const statusClass =
    status === 'conflict' || status === 'error'
      ? 'text-danger'
      : status === 'saving' || status === 'dirty'
        ? 'text-secondary'
        : 'text-muted';

  return (
    <div className="topaz-workspace flex h-full min-h-0 bg-editor">
      <Sidebar
        vault={vault}
        vaults={vaultList}
        open={sidebarOpen}
        width={leftWidth}
        activePath={notePath}
        onCreateNote={createNote}
        creating={creatingNote}
        createError={createError}
        onToggleSidebar={toggleSidebar}
      />

      {isMobile && mobileSidebarOpen ? (
        <button
          type="button"
          aria-label="close file sidebar"
          className="topaz-sidebar-backdrop"
          onClick={() => setMobileSidebarOpen(false)}
        />
      ) : null}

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

      <div className="workspace-main flex min-h-0 min-w-0 flex-1 flex-col bg-editor">
        <header className="topaz-main-topbar">
          {!sidebarOpen ? (
            <button
              type="button"
              className="topaz-topbar-icon mb-1 ml-1 self-center"
              aria-label="toggle file sidebar"
              aria-controls="topaz-sidebar"
              aria-pressed={false}
              title="toggle sidebar (ctrl+b)"
              onClick={toggleSidebar}
            >
              <PanelLeft size={17} aria-hidden="true" />
            </button>
          ) : null}
          <div
            role="tablist"
            aria-label="open tabs"
            className="topaz-scroll flex h-full min-w-0 flex-1 items-end gap-1 overflow-x-auto pl-2"
          >
            <div
              role="tab"
              aria-selected="true"
              className="topaz-tab"
              title={notePath ?? 'new tab'}
            >
              <span className="min-w-0 flex-1 truncate">{activeTitle ?? 'new tab'}</span>
              <button
                type="button"
                aria-label="close tab"
                className="topaz-tab-close"
                onClick={closeTab}
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>
            <button
              type="button"
              className="topaz-topbar-icon mb-1 ml-1 self-center"
              aria-label="new note"
              title="new note (ctrl+n)"
              onClick={createNote}
              disabled={creatingNote}
            >
              <Plus size={16} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="topaz-note-toolbar">
          <button
            type="button"
            className="topaz-toolbar-btn"
            aria-label="back"
            title="back (alt+left)"
            disabled={historyIndex === 0}
            onClick={goBack}
          >
            <ArrowLeft size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="topaz-toolbar-btn"
            aria-label="forward"
            title="forward (alt+right)"
            disabled={historyIndex >= historyLength - 1}
            onClick={goForward}
          >
            <ArrowRight size={16} aria-hidden="true" />
          </button>
          <span className="ml-2 min-w-0 flex-1 truncate text-[14px] text-secondary">
            {activeTitle ?? 'new tab'}
          </span>
          {hasNote ? (
            <span
              role="status"
              aria-live="polite"
              className={`hidden min-w-0 truncate text-[11px] sm:inline ${statusClass}`}
            >
              {saveStatusLabel(status)} · {formatWords(stats.words)}
            </span>
          ) : null}
          <div ref={menuRef} className="relative ml-1">
            <button
              type="button"
              className="topaz-toolbar-btn"
              aria-label="more actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuPath((current) => (current === location.pathname ? null : location.pathname))}
            >
              <Ellipsis size={17} aria-hidden="true" />
            </button>
            {menuOpen ? (
              <div className="topaz-note-menu" role="menu" aria-label="more actions">
                <button
                  type="button"
                  role="menuitem"
                  className="topaz-menu-item"
                  onClick={() => {
                    setMenuPath(null);
                    createNote();
                  }}
                  disabled={creatingNote}
                >
                  <SquarePen size={15} aria-hidden="true" />
                  new note
                </button>
                {notePath ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="topaz-menu-item"
                    onClick={() => {
                      setMenuPath(null);
                      closeTab();
                    }}
                  >
                    <X size={15} aria-hidden="true" />
                    close tab
                  </button>
                ) : null}
                <div className="topaz-menu-separator" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  className="topaz-menu-item"
                  onClick={() => {
                    setMenuPath(null);
                    navigate('/');
                  }}
                >
                  <Home size={15} aria-hidden="true" />
                  all vaults
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="topaz-menu-item"
                  onClick={() => {
                    setMenuPath(null);
                    logoutMutation.mutate();
                  }}
                  disabled={logoutMutation.isPending}
                >
                  <LogOut size={15} aria-hidden="true" />
                  sign out
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <main className="relative min-h-0 flex-1 overflow-hidden bg-editor">
          {!notePath ? (
            <div className="flex h-full flex-col items-center justify-center px-6">
              <div className="topaz-quick-stack">
                <button
                  type="button"
                  className="topaz-quick-action"
                  onClick={createNote}
                  disabled={creatingNote}
                >
                  <PenLine size={15} aria-hidden="true" className="flex-none text-secondary" />
                  <span className="min-w-0 flex-1 truncate">new note</span>
                  <kbd className="topaz-kbd">Ctrl N</kbd>
                </button>
                <button
                  type="button"
                  className="topaz-quick-action"
                  onClick={() => setSwitcherOpen(true)}
                >
                  <Search size={15} aria-hidden="true" className="flex-none text-secondary" />
                  <span className="min-w-0 flex-1 truncate">go to file</span>
                  <kbd className="topaz-kbd">Ctrl O</kbd>
                </button>
                <button
                  type="button"
                  className="topaz-quick-action"
                  aria-label="toggle sidebar"
                  onClick={toggleSidebar}
                >
                  <PanelLeft size={15} aria-hidden="true" className="flex-none text-secondary" />
                  <span className="min-w-0 flex-1 truncate">sidebar</span>
                  <kbd className="topaz-kbd">Ctrl B</kbd>
                </button>
                <button
                  type="button"
                  className="topaz-quick-action"
                  onClick={() => navigate('/')}
                >
                  <Home size={15} aria-hidden="true" className="flex-none text-secondary" />
                  <span className="min-w-0 flex-1 truncate">all vaults</span>
                </button>
              </div>
            </div>
          ) : noteQuery.isPending ? (
            <div
              role="status"
              className="flex h-full items-center justify-center text-[12px] text-muted"
            >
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
            <div className="flex h-full items-center justify-center text-[12px] text-muted">
              nothing open
            </div>
          )}
        </main>
      </div>

      {switcherOpen ? (
        <QuickSwitcher
          vault={vault}
          onClose={() => setSwitcherOpen(false)}
          onSelect={(path) => {
            setSwitcherOpen(false);
            navigate(noteRoute(vault, path));
          }}
        />
      ) : null}
    </div>
  );
}
