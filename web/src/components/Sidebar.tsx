import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, DragEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Bookmark,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  FolderPlus,
  LayoutGrid,
  PanelLeft,
  RefreshCw,
  Search,
  Settings,
  SquarePen,
} from 'lucide-react';
import { FileTree } from './FileTree';
import { GemMark } from './GemMark';
import { vaultRoute } from '../lib/routes';
import type { Vault } from '../lib/types';

interface SidebarProps {
  vault: string;
  vaults: Vault[];
  open: boolean;
  width: number;
  activePath: string | null;
  onOpenNote: (path: string, newTab?: boolean) => void;
  onPathMoved: (from: string, to: string) => void;
  onPathDeleted?: (path: string) => void;
  onCreateNote: () => void;
  creating: boolean;
  createError: string | null;
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
  onOpenSearch: () => void;
  showMiniSidebar?: boolean;
  renamePath?: string | null;
  onRenamePathHandled?: () => void;
}

export function Sidebar({
  vault,
  vaults,
  open,
  width,
  activePath,
  onOpenNote,
  onPathMoved,
  onPathDeleted,
  onCreateNote,
  creating,
  createError,
  onToggleSidebar,
  onOpenSettings,
  onOpenSearch,
  showMiniSidebar = false,
  renamePath = null,
  onRenamePathHandled,
}: SidebarProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [treeResetKey, setTreeResetKey] = useState(0);
  const [createFolderSignal, setCreateFolderSignal] = useState(0);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [vaultMenuOpen, setVaultMenuOpen] = useState(false);
  const vaultSwitcherRef = useRef<HTMLDivElement>(null);
  const vaultTriggerRef = useRef<HTMLButtonElement>(null);

  const options = vaults.some((item) => item.name === vault)
    ? vaults
    : [{ name: vault }, ...vaults];

  useEffect(() => {
    if (!vaultMenuOpen) return;
    const menu = vaultSwitcherRef.current;
    menu?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true });

    const closeMenu = () => setVaultMenuOpen(false);
    const handlePointerDown = (event: MouseEvent) => {
      if (!vaultSwitcherRef.current?.contains(event.target as Node)) closeMenu();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMenu();
        vaultTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('blur', closeMenu);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('blur', closeMenu);
    };
  }, [vaultMenuOpen]);

  function handleVaultMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = Array.from(
      vaultSwitcherRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)',
      ) ?? [],
    );
    if (items.length === 0) return;
    const activeIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    const nextIndex =
      event.key === 'ArrowDown'
        ? (activeIndex + 1) % items.length
        : (activeIndex - 1 + items.length) % items.length;
    items[nextIndex]?.focus();
  }

  // Drops land in the file tree below. Keep stray OS file drags over the
  // rest of the sidebar from making the browser navigate to the file.
  const preventFileDrop = (event: DragEvent<HTMLElement>) => {
    const types = event.dataTransfer?.types;
    if (types && Array.from(types).includes('Files')) {
      event.preventDefault();
    }
  };

  const refreshTree = () => {
    void queryClient.invalidateQueries({ queryKey: ['files', vault] });
  };

  return (
    <aside
      id="topaz-sidebar"
      aria-label="file sidebar"
      className={`topaz-sidebar ${open ? 'is-open' : ''}`}
      onDragOver={preventFileDrop}
      onDrop={preventFileDrop}
      style={
        {
          width: open ? `${width}px` : '0px',
          '--sidebar-width': `${width}px`,
        } as CSSProperties
      }
    >
      <div className="topaz-sidebar-inner">
        {!showMiniSidebar ? (
          <div className="topaz-sidebar-topbar">
            <button
              type="button"
              className="topaz-topbar-icon topaz-logo-btn text-accent"
              aria-label="all vaults"
              title="all vaults"
              onClick={() => navigate('/', { state: { showPicker: true } })}
            >
              <GemMark size={18} />
            </button>
            <div className="flex-1" />
            <button
              type="button"
              className="topaz-topbar-icon"
              aria-label="toggle file sidebar"
              aria-controls="topaz-sidebar"
              aria-pressed={open}
              title="toggle sidebar (ctrl+b)"
              onClick={onToggleSidebar}
            >
              <PanelLeft size={17} aria-hidden="true" />
            </button>
          </div>
        ) : null}

        <div className="topaz-sidebar-toolbar">
          <button
            type="button"
            className="topaz-icon-btn"
            aria-label="new note"
            title="new note (ctrl+n)"
            onClick={onCreateNote}
            disabled={creating}
          >
            <SquarePen size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="topaz-icon-btn"
            aria-label="new folder"
            title="new folder"
            onClick={() => {
              setBookmarkedOnly(false);
              setCreateFolderSignal((value) => value + 1);
            }}
          >
            <FolderPlus size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="topaz-icon-btn"
            aria-label="show bookmarked files"
            aria-pressed={bookmarkedOnly}
            title="bookmarked files"
            onClick={() => setBookmarkedOnly((current) => !current)}
          >
            <Bookmark size={15} aria-hidden="true" fill={bookmarkedOnly ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            className="topaz-icon-btn"
            aria-label="search vault"
            title="search files (ctrl+shift+f)"
            onClick={onOpenSearch}
          >
            <Search size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="topaz-icon-btn"
            aria-label="refresh files"
            title="refresh files"
            onClick={refreshTree}
          >
            <RefreshCw size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="topaz-icon-btn"
            aria-label="collapse folders"
            title="collapse folders"
            onClick={() => setTreeResetKey((key) => key + 1)}
          >
            <ChevronsDownUp size={16} aria-hidden="true" />
          </button>
        </div>

        {createError ? (
          <p role="alert" className="px-4 pb-1 text-[11px] text-danger">
            {createError}
          </p>
        ) : null}

        <div className="topaz-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          <FileTree
            key={treeResetKey}
            vault={vault}
            activePath={activePath}
            onOpenNote={onOpenNote}
            onPathMoved={onPathMoved}
            onPathDeleted={onPathDeleted}
            onCreateNote={onCreateNote}
            creating={creating}
            bookmarkedOnly={bookmarkedOnly}
            renamePath={renamePath}
            onRenamePathHandled={onRenamePathHandled}
            createFolderSignal={createFolderSignal}
          />
        </div>

        <div className="topaz-sidebar-footer">
          <div className="topaz-vault-switcher" ref={vaultSwitcherRef}>
            <button
              ref={vaultTriggerRef}
              type="button"
              className="topaz-vault-trigger"
              aria-label="switch vault"
              aria-haspopup="menu"
              aria-expanded={vaultMenuOpen}
              title="switch vault"
              onClick={() => setVaultMenuOpen((current) => !current)}
            >
              <ChevronsUpDown size={14} aria-hidden="true" className="topaz-vault-chevrons" />
              <span className="truncate">{vault}</span>
            </button>
            {vaultMenuOpen ? (
              <div
                className="topaz-vault-menu"
                role="menu"
                aria-label="switch vault"
                onKeyDown={handleVaultMenuKeyDown}
              >
                {options.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    role="menuitem"
                    className="topaz-menu-item topaz-vault-option"
                    aria-current={item.name === vault ? 'true' : undefined}
                    onClick={() => {
                      setVaultMenuOpen(false);
                      if (item.name !== vault) navigate(vaultRoute(item.name));
                    }}
                  >
                    <span className="min-w-0 flex-1 truncate">{item.name}</span>
                    {item.name === vault ? <Check size={14} aria-hidden="true" /> : null}
                  </button>
                ))}
                <div className="topaz-menu-separator" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  className="topaz-menu-item"
                  onClick={() => {
                    setVaultMenuOpen(false);
                    navigate('/', { state: { showPicker: true } });
                  }}
                >
                  <LayoutGrid size={15} aria-hidden="true" />
                  manage vaults
                </button>
              </div>
            ) : null}
          </div>
          <button
            type="button"
            className="topaz-icon-btn h-7 w-7"
            aria-label="settings"
            title="settings (ctrl+,)"
            onClick={onOpenSettings}
          >
            <Settings size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
  );
}
