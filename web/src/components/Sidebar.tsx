import { useState } from 'react';
import type { CSSProperties, DragEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Bookmark,
  ChevronDown,
  ChevronsDownUp,
  FolderPlus,
  PanelLeft,
  RefreshCw,
  Search,
  Settings,
  SquarePen,
} from 'lucide-react';
import { FileTree } from './FileTree';
import { NewFolderDialog } from './FileDialogs';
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
}: SidebarProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [treeResetKey, setTreeResetKey] = useState(0);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);

  const options = vaults.some((item) => item.name === vault)
    ? vaults
    : [{ name: vault }, ...vaults];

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
            onClick={() => setNewFolderOpen(true)}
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
          />
        </div>

        <div className="topaz-sidebar-footer">
          <label className="topaz-vault-switcher">
            <span className="sr-only">switch vault</span>
            <select
              value={vault}
              onChange={(event) => navigate(vaultRoute(event.target.value))}
              className="topaz-vault-select"
              aria-label="switch vault"
            >
              {options.map((item) => (
                <option key={item.name} value={item.name}>
                  {item.name}
                </option>
              ))}
            </select>
            <ChevronDown
              size={14}
              aria-hidden="true"
              className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-muted"
            />
          </label>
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
      {newFolderOpen ? (
        <NewFolderDialog vault={vault} onClose={() => setNewFolderOpen(false)} />
      ) : null}
    </aside>
  );
}
