import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Ellipsis,
  Home,
  LayoutGrid,
  LogOut,
  Network,
  PanelLeft,
  PenLine,
  Plus,
  Search,
  Settings,
  SquarePen,
  X,
} from 'lucide-react';
import { ApiError, createCanvas, getNote, listVaults } from '../lib/api';
import { isImagePath } from '../lib/attachments';
import { formatWords, saveStatusLabel } from '../lib/format';
import type { SaveStatus, TextStats } from '../lib/format';
import {
  invalidateVaultFiles,
  useCreateNote,
  useLogout,
  useVaultSettings,
} from '../lib/hooks';
import { applySettingsToDocument, setLastOpen } from '../lib/settings';
import {
  GRAPH_TAB,
  canvasRoute,
  canvasTitleFromPath,
  fileName,
  graphRoute,
  isCanvasPath,
  noteRoute,
  noteTitleFromPath,
  parseCanvasPath,
  parseGraphPath,
  parseWorkspacePath,
  vaultRoute,
} from '../lib/routes';
import {
  LEFT_SIDEBAR_MAX,
  LEFT_SIDEBAR_MIN,
  useUiStore,
} from '../lib/store';
import type { Note, Vault } from '../lib/types';
import { AttachmentPreview } from './AttachmentPreview';
import { EmptyState } from './EmptyState';
import { GraphView } from './GraphView';
import { CanvasView } from '../canvas/CanvasView';
import { NoteEditor } from './NoteEditor';
import { QuickSwitcher } from './QuickSwitcher';
import { Ribbon } from './Ribbon';
import { SettingsDialog } from './SettingsDialog';
import { VaultSearchDialog } from './VaultSearchDialog';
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

function TabTitle({ vault, path }: { vault: string; path: string }) {
  const queryClient = useQueryClient();
  const attachment = isImagePath(path);
  const cached = queryClient.getQueryData<Note>(['note', vault, path]);
  const noteQuery = useQuery({
    queryKey: ['note', vault, path],
    queryFn: () => getNote(vault, path),
    enabled: !attachment && !cached,
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const title = attachment
    ? fileName(path)
    : noteQuery.data?.title ?? cached?.title ?? noteTitleFromPath(path);
  return <>{title}</>;
}

function tabRoute(vault: string, tab: string): string {
  if (tab === GRAPH_TAB) return graphRoute(vault);
  if (isCanvasPath(tab)) return canvasRoute(vault, tab);
  return noteRoute(vault, tab);
}

export function WorkspaceRoute() {
  const location = useLocation();
  const canvas = parseCanvasPath(location.pathname);
  if (canvas) {
    return (
      <Workspace
        key={canvas.vault}
        vault={canvas.vault}
        notePath={null}
        canvasPath={canvas.canvasPath}
      />
    );
  }
  const graph = parseGraphPath(location.pathname);
  if (graph) {
    return <Workspace key={graph.vault} vault={graph.vault} notePath={null} graph />;
  }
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
  graph?: boolean;
  canvasPath?: string | null;
}

function Workspace({ vault, notePath, graph = false, canvasPath = null }: WorkspaceProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const isMobile = useIsMobile();
  const logoutMutation = useLogout();
  const queryClient = useQueryClient();
  const activeTabKey = graph ? GRAPH_TAB : canvasPath ?? notePath;
  const [mobileDrawer, setMobileDrawer] = useState<{
    tabKey: string | null;
    open: boolean;
  }>({ tabKey: activeTabKey, open: false });
  const mobileSidebarOpen = mobileDrawer.open && mobileDrawer.tabKey === activeTabKey;
  const setMobileSidebarOpen = useCallback(
    (open: boolean) => {
      setMobileDrawer({ tabKey: activeTabKey, open });
    },
    [activeTabKey],
  );
  const leftOpen = useUiStore((state) => state.left[vault]?.open ?? true);
  const leftWidth = useUiStore((state) => state.left[vault]?.width ?? 260);
  const toggleLeft = useUiStore((state) => state.toggleLeft);
  const setLeftWidth = useUiStore((state) => state.setLeftWidth);

  const sidebarOpen = isMobile ? mobileSidebarOpen : leftOpen;
  const [dragging, setDragging] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsQuery = useVaultSettings(vault);
  const settings = settingsQuery.data;
  const showMiniSidebar = settings?.appearance.showMiniSidebar ?? true;

  useEffect(() => {
    if (settings) applySettingsToDocument(settings, vault);
  }, [settings, vault]);

  useEffect(() => {
    setLastOpen(vault, notePath);
  }, [vault, notePath]);
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const menuOpen = menuPath === location.pathname;
  const menuRef = useRef<HTMLDivElement>(null);

  const [status, setStatus] = useState<SaveStatus>('saved');
  const [stats, setStats] = useState<TextStats>({ words: 0, chars: 0 });
  const [tabs, setTabs] = useState<string[]>(() => {
    if (graph) return [GRAPH_TAB];
    if (canvasPath) return [canvasPath];
    return notePath ? [notePath] : [];
  });
  const [treeRenamePath, setTreeRenamePath] = useState<string | null>(null);
  const clearTreeRenamePath = useCallback(() => setTreeRenamePath(null), []);

  const visibleTabs = useMemo(() => {
    if (!activeTabKey || tabs.includes(activeTabKey)) return tabs;
    return [...tabs, activeTabKey];
  }, [activeTabKey, tabs]);

  const tabTrackRef = useRef<HTMLDivElement>(null);
  const [tabIndicator, setTabIndicator] = useState({ left: 0, width: 0 });
  const [tabIndicatorReady, setTabIndicatorReady] = useState(false);

  useLayoutEffect(() => {
    const track = tabTrackRef.current;
    let active: HTMLElement | null = null;
    const update = () => {
      active = track?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? null;
      if (!active) return;
      const next = { left: active.offsetLeft, width: active.offsetWidth };
      setTabIndicator((current) =>
        current.left === next.left && current.width === next.width ? current : next,
      );
    };
    update();
    let frame = 0;
    if (!tabIndicatorReady) {
      frame = window.requestAnimationFrame(() => {
        update();
        setTabIndicatorReady(true);
      });
    }
    const observer =
      track && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (track && observer) observer.observe(track);
    if (active && observer) observer.observe(active);
    window.addEventListener('resize', update);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [visibleTabs, activeTabKey, graph, tabIndicatorReady]);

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
  const activeIsAttachment = Boolean(notePath) && isImagePath(notePath ?? '');

  const noteQuery = useQuery({
    queryKey: ['note', vault, notePath],
    queryFn: () => getNote(vault, notePath ?? ''),
    enabled: Boolean(notePath) && !activeIsAttachment && vaultKnown,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const openCreatedNote = useCallback(
    (note: Note) => {
      setTabs((current) => {
        const withActive =
          notePath && !current.includes(notePath) ? [...current, notePath] : current;
        return withActive.includes(note.path) ? withActive : [...withActive, note.path];
      });
      setTreeRenamePath(note.path);
      navigate(noteRoute(vault, note.path));
    },
    [navigate, notePath, vault],
  );

  const createNoteMutation = useCreateNote(vault, openCreatedNote);
  const mutateCreateNote = createNoteMutation.mutate;
  const creatingNote = createNoteMutation.isPending;

  const openNote = useCallback(
    (path: string, newTab = false) => {
      const focusNewTabs = settings?.files.focusNewTabs ?? true;
      if (path === activeTabKey) return;
      if (newTab && !focusNewTabs) {
        setTabs((current) => {
          const withActive =
            activeTabKey && !current.includes(activeTabKey)
              ? [...current, activeTabKey]
              : current;
          return withActive.includes(path) ? withActive : [...withActive, path];
        });
        return;
      }
      setTabs((current) => {
        const withActive =
          activeTabKey && !current.includes(activeTabKey)
            ? [...current, activeTabKey]
            : current;
        if (withActive.includes(path)) return withActive;
        if (newTab) return [...withActive, path];
        const activeIndex = activeTabKey ? withActive.indexOf(activeTabKey) : -1;
        if (activeIndex >= 0) {
          const next = [...withActive];
          next[activeIndex] = path;
          return next;
        }
        return [...withActive, path];
      });
      navigate(tabRoute(vault, path));
    },
    [activeTabKey, navigate, settings?.files.focusNewTabs, vault],
  );

  const createCanvasMutation = useMutation({
    mutationFn: () => createCanvas(vault, ''),
    onSuccess: (created) => {
      invalidateVaultFiles(queryClient, vault);
      setTreeRenamePath(created.path);
      openNote(created.path);
    },
  });

  const activeTabKeyRef = useRef(activeTabKey);
  useLayoutEffect(() => {
    activeTabKeyRef.current = activeTabKey;
  }, [activeTabKey]);

  const lastNotePathRef = useRef<string | null>(notePath);
  useEffect(() => {
    if (notePath) lastNotePathRef.current = notePath;
  }, [notePath]);

  const handlePathMoved = useCallback(
    (from: string, to: string) => {
      const activePath = activeTabKeyRef.current;
      const renamePath = (path: string) => {
        if (path === from) return to;
        if (path.startsWith(`${from}/`)) return `${to}${path.slice(from.length)}`;
        return path;
      };
      setTabs((current) => {
        const withActive =
          activePath && !current.includes(activePath) ? [...current, activePath] : current;
        const mapped = withActive.map(renamePath);
        return mapped.filter((path, index) => mapped.indexOf(path) === index);
      });
      if (activePath) {
        const nextActive = renamePath(activePath);
        if (nextActive !== activePath) {
          navigate(tabRoute(vault, nextActive), { replace: true });
        }
      }
    },
    [navigate, vault],
  );

  useEffect(() => {
    const title = graph
      ? 'graph'
      : canvasPath
        ? canvasTitleFromPath(canvasPath)
        : activeIsAttachment && notePath
          ? fileName(notePath)
          : noteQuery.data?.title;
    document.title = title ? `${title} — topaz` : 'topaz';
    return () => {
      document.title = 'topaz';
    };
  }, [activeIsAttachment, canvasPath, graph, notePath, noteQuery.data?.title]);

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

  const closeTab = useCallback(
    (path: string) => {
      const index = visibleTabs.indexOf(path);
      if (index < 0) return;
      const remaining = visibleTabs.filter((item) => item !== path);
      setTabs(remaining);
      if (path === activeTabKey) {
        const next = remaining[index] ?? remaining[index - 1] ?? null;
        if (next) {
          navigate(tabRoute(vault, next));
        } else {
          navigate(vaultRoute(vault));
        }
      }
    },
    [activeTabKey, navigate, vault, visibleTabs],
  );

  const handlePathDeleted = useCallback(
    (path: string) => {
      closeTab(path);
      setTabs((current) => current.filter((item) => item !== path));
    },
    [closeTab],
  );

  const toggleGraph = useCallback(() => {
    if (graph) {
      const last = lastNotePathRef.current;
      let previous = last && tabs.includes(last) && last !== GRAPH_TAB ? last : null;
      if (!previous) {
        for (let index = tabs.length - 1; index >= 0; index -= 1) {
          if (tabs[index] !== GRAPH_TAB) {
            previous = tabs[index];
            break;
          }
        }
      }
      navigate(previous ? tabRoute(vault, previous) : vaultRoute(vault));
    } else {
      setTabs((current) => {
        const withActive =
          activeTabKey && !current.includes(activeTabKey)
            ? [...current, activeTabKey]
            : current;
        if (withActive.includes(GRAPH_TAB)) {
          return [...withActive.filter((item) => item !== GRAPH_TAB), GRAPH_TAB];
        }
        return [...withActive, GRAPH_TAB];
      });
      navigate(graphRoute(vault));
    }
  }, [activeTabKey, graph, navigate, tabs, vault]);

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
      if (key === ',') {
        event.preventDefault();
        setSettingsOpen(true);
      } else if (key === 'n') {
        event.preventDefault();
        createNote();
      } else if (key === 'b') {
        event.preventDefault();
        toggleSidebar();
      } else if (event.shiftKey && key === 'f') {
        event.preventDefault();
        setSearchOpen(true);
      } else if (key === 'o' || key === 'p') {
        event.preventDefault();
        setSwitcherOpen(true);
      } else if (key === 'g') {
        event.preventDefault();
        toggleGraph();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    createNote,
    goBack,
    goForward,
    historyIndex,
    historyLength,
    toggleGraph,
    toggleSidebar,
  ]);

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
    : createCanvasMutation.isError
      ? createCanvasMutation.error instanceof Error
        ? createCanvasMutation.error.message
        : 'could not create canvas'
      : null;

  const activeTitle = graph
    ? 'graph'
    : canvasPath
      ? canvasTitleFromPath(canvasPath)
      : activeIsAttachment && notePath
        ? fileName(notePath)
        : noteQuery.data?.title ??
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
      {showMiniSidebar ? (
        <Ribbon
          sidebarOpen={sidebarOpen}
          graphOpen={graph}
          creatingCanvas={createCanvasMutation.isPending}
          onToggleSidebar={toggleSidebar}
          onOpenQuickSwitcher={() => setSwitcherOpen(true)}
          onOpenGraph={toggleGraph}
          onCreateCanvas={() => createCanvasMutation.mutate()}
        />
      ) : null}

      <Sidebar
        vault={vault}
        vaults={vaultList}
        open={sidebarOpen}
        width={leftWidth}
        activePath={graph ? null : canvasPath ?? notePath}
        onOpenNote={openNote}
        onPathMoved={handlePathMoved}
        onPathDeleted={handlePathDeleted}
        onCreateNote={createNote}
        creating={creatingNote}
        createError={createError}
        onToggleSidebar={toggleSidebar}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenSearch={() => setSearchOpen(true)}
        showMiniSidebar={showMiniSidebar}
        renamePath={treeRenamePath}
        onRenamePathHandled={clearTreeRenamePath}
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
            className="topaz-tab-strip topaz-scroll flex h-full min-w-0 flex-1 items-end gap-1 overflow-x-auto pl-3"
          >
            <div ref={tabTrackRef} className="topaz-tab-track">
              <div
                aria-hidden="true"
                className="topaz-tab-indicator"
                data-ready={tabIndicatorReady ? 'true' : 'false'}
                style={{
                  width: `${tabIndicator.width}px`,
                  transform: `translate3d(${tabIndicator.left}px, 0, 0)`,
                }}
              />
              {visibleTabs.length === 0 ? (
                <div role="tab" aria-selected="true" className="topaz-tab" title="new tab">
                  <span className="topaz-tab-label min-w-0 flex-1 truncate">new tab</span>
                </div>
              ) : (
                visibleTabs.map((path) => {
                  const selected = path === activeTabKey;
                  const isCanvasTab = path !== GRAPH_TAB && isCanvasPath(path);
                  return (
                    <div
                      key={path}
                      role="tab"
                      aria-selected={selected}
                      tabIndex={0}
                      className="topaz-tab"
                      title={path === GRAPH_TAB ? 'graph' : path}
                      onClick={() => {
                        if (!selected) {
                          navigate(tabRoute(vault, path));
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          if (!selected) {
                            navigate(tabRoute(vault, path));
                          }
                        }
                      }}
                    >
                      {path === GRAPH_TAB ? (
                        <>
                          <Network size={13} aria-hidden="true" className="flex-none" />
                          <span className="topaz-tab-label min-w-0 flex-1 truncate">graph</span>
                        </>
                      ) : isCanvasTab ? (
                        <>
                          <LayoutGrid size={13} aria-hidden="true" className="flex-none" />
                          <span className="topaz-tab-label min-w-0 flex-1 truncate">
                            {canvasTitleFromPath(path)}
                          </span>
                        </>
                      ) : (
                        <span className="topaz-tab-label min-w-0 flex-1 truncate">
                          <TabTitle vault={vault} path={path} />
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={
                          path === GRAPH_TAB
                            ? 'close graph'
                            : isCanvasTab
                              ? `close ${canvasTitleFromPath(path)}`
                              : `close ${noteTitleFromPath(path)}`
                        }
                        className="topaz-tab-close"
                        onClick={(event) => {
                          event.stopPropagation();
                          closeTab(path);
                        }}
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    </div>
                  );
                })
              )}
              <button
                type="button"
                className="topaz-topbar-icon topaz-tab-add ml-1 self-center"
                aria-label="new note"
                title="new note (ctrl+n)"
                onClick={createNote}
                disabled={creatingNote}
              >
                <Plus size={16} aria-hidden="true" />
              </button>
            </div>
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
          ) : canvasPath ? (
            <span
              role="status"
              aria-live="polite"
              className={`hidden min-w-0 truncate text-[11px] sm:inline ${statusClass}`}
            >
              {saveStatusLabel(status)}
            </span>
          ) : null}
          <button
            type="button"
            className="topaz-toolbar-btn"
            aria-label="graph view"
            aria-pressed={graph}
            title="graph view (ctrl+g)"
            onClick={() => navigate(graphRoute(vault))}
          >
            <Network size={16} aria-hidden="true" />
          </button>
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
                {activeTabKey ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="topaz-menu-item"
                    onClick={() => {
                      setMenuPath(null);
                      closeTab(activeTabKey);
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
                    navigate('/', { state: { showPicker: true } });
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
                    setSettingsOpen(true);
                  }}
                >
                  <Settings size={15} aria-hidden="true" />
                  settings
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
          {graph ? (
            <GraphView vault={vault} onOpenNote={(path) => openNote(path)} />
          ) : canvasPath ? (
            <CanvasView
              key={`${vault}\u0000${canvasPath}`}
              vault={vault}
              path={canvasPath}
              onOpenNote={(path) => openNote(path, true)}
              onStatusChange={setStatus}
            />
          ) : !notePath ? (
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
                  onClick={() => navigate(graphRoute(vault))}
                >
                  <Network size={15} aria-hidden="true" className="flex-none text-secondary" />
                  <span className="min-w-0 flex-1 truncate">graph</span>
                  <kbd className="topaz-kbd">Ctrl G</kbd>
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
                  onClick={() => navigate('/', { state: { showPicker: true } })}
                >
                  <Home size={15} aria-hidden="true" className="flex-none text-secondary" />
                  <span className="min-w-0 flex-1 truncate">all vaults</span>
                </button>
              </div>
            </div>
          ) : activeIsAttachment && notePath ? (
            <AttachmentPreview key={notePath} vault={vault} path={notePath} />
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
              key={`${vault}\u0000${notePath}\u0000${settings?.editor.inlineTitle === false ? 'plain' : 'inline'}\u0000${settings?.editor.spellcheck === false ? 'nospell' : 'spell'}`}
              vault={vault}
              path={notePath}
              initialNote={noteQuery.data}
              onStatusChange={setStatus}
              onStatsChange={setStats}
              onPathMoved={handlePathMoved}
              inlineTitle={settings?.editor.inlineTitle ?? true}
              spellcheck={settings?.editor.spellcheck ?? true}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-[12px] text-muted">
              nothing open
            </div>
          )}
        </main>
      </div>

      {settingsOpen ? (
        <SettingsDialog key={vault} vault={vault} onClose={() => setSettingsOpen(false)} />
      ) : null}

      {switcherOpen ? (
        <QuickSwitcher
          vault={vault}
          onClose={() => setSwitcherOpen(false)}
          onSelect={(path) => {
            setSwitcherOpen(false);
            openNote(path);
          }}
        />
      ) : null}

      {searchOpen ? (
        <VaultSearchDialog
          vault={vault}
          onClose={() => setSearchOpen(false)}
          onSelect={(path) => {
            setSearchOpen(false);
            openNote(path);
          }}
        />
      ) : null}
    </div>
  );
}
