import type { CSSProperties } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { FileTree } from './FileTree';
import { vaultRoute } from '../lib/routes';
import type { Vault } from '../lib/types';

interface SidebarProps {
  vault: string;
  vaults: Vault[];
  open: boolean;
  width: number;
  activePath: string | null;
  onCreateNote: () => void;
  creating: boolean;
  createError: string | null;
}

export function Sidebar({
  vault,
  vaults,
  open,
  width,
  activePath,
  onCreateNote,
  creating,
  createError,
}: SidebarProps) {
  const navigate = useNavigate();
  const options = vaults.some((item) => item.name === vault)
    ? vaults
    : [{ name: vault }, ...vaults];

  return (
    <aside
      id="topaz-sidebar"
      aria-label="file sidebar"
      className={`topaz-sidebar ${open ? 'is-open' : ''}`}
      style={
        {
          width: open ? `${width}px` : '0px',
          '--sidebar-width': `${width}px`,
        } as CSSProperties
      }
    >
      <div className="topaz-sidebar-inner">
        <div className="border-b border-hairline p-2">
          <label className="relative block">
            <span className="sr-only">switch vault</span>
            <select
              value={vault}
              onChange={(event) => navigate(vaultRoute(event.target.value))}
              className="topaz-input h-[30px] cursor-pointer appearance-none pr-8"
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
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted"
            />
          </label>
        </div>

        <div className="flex items-center justify-between px-3 pb-1 pt-2">
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
            files
          </span>
          <button
            type="button"
            className="topaz-icon-btn h-6 w-6"
            aria-label="new note"
            title="new note (ctrl+n)"
            onClick={onCreateNote}
            disabled={creating}
          >
            <Plus size={15} aria-hidden="true" />
          </button>
        </div>

        {createError ? (
          <p role="alert" className="px-3 pb-1 text-[11px] text-danger">
            {createError}
          </p>
        ) : null}

        <div className="topaz-scroll min-h-0 flex-1 overflow-y-auto pb-2">
          <FileTree
            vault={vault}
            activePath={activePath}
            onCreateNote={onCreateNote}
            creating={creating}
          />
        </div>

        <div className="border-t border-hairline px-3 py-2 text-[11px] text-muted">
          local files · markdown
        </div>
      </div>
    </aside>
  );
}
