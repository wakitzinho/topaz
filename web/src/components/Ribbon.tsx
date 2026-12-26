import { LayoutGrid, LogOut, Network, PanelLeft, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { GemMark } from './GemMark';
import { useLogout } from '../lib/hooks';

interface RibbonProps {
  sidebarOpen: boolean;
  graphOpen: boolean;
  creatingCanvas: boolean;
  onToggleSidebar: () => void;
  onOpenQuickSwitcher: () => void;
  onOpenGraph: () => void;
  onCreateCanvas: () => void;
}

export function Ribbon({
  sidebarOpen,
  graphOpen,
  creatingCanvas,
  onToggleSidebar,
  onOpenQuickSwitcher,
  onOpenGraph,
  onCreateCanvas,
}: RibbonProps) {
  const navigate = useNavigate();
  const logoutMutation = useLogout();

  return (
    <nav
      aria-label="app ribbon"
      className="topaz-ribbon flex flex-col items-center gap-1 py-2 max-md:flex-row max-md:justify-between max-md:px-2 max-md:py-0"
    >
      <button
        type="button"
        className="topaz-icon-btn topaz-logo-btn max-md:h-11 max-md:w-11"
        aria-label="all vaults"
        title="vaults"
        onClick={() => navigate('/', { state: { showPicker: true } })}
      >
        <span className="text-accent">
          <GemMark size={20} />
        </span>
      </button>

      <button
        type="button"
        className="topaz-icon-btn max-md:h-11 max-md:w-11"
        aria-label="toggle file sidebar"
        aria-controls="topaz-sidebar"
        aria-pressed={sidebarOpen}
        title="toggle sidebar (ctrl+b)"
        onClick={onToggleSidebar}
      >
        <PanelLeft size={17} aria-hidden="true" />
      </button>

      <span aria-hidden="true" className="topaz-ribbon-separator" />

      <button
        type="button"
        className="topaz-icon-btn max-md:h-11 max-md:w-11"
        aria-label="quick switcher"
        title="quick switcher (ctrl+o)"
        onClick={onOpenQuickSwitcher}
      >
        <Search size={17} aria-hidden="true" />
      </button>

      <button
        type="button"
        className="topaz-icon-btn max-md:h-11 max-md:w-11"
        aria-label="open in graph view"
        aria-pressed={graphOpen}
        title="open in graph view (ctrl+g)"
        onClick={onOpenGraph}
      >
        <Network size={17} aria-hidden="true" />
      </button>

      <button
        type="button"
        className="topaz-icon-btn max-md:h-11 max-md:w-11"
        aria-label="new canvas"
        title="new canvas"
        onClick={onCreateCanvas}
        disabled={creatingCanvas}
      >
        <LayoutGrid size={17} aria-hidden="true" />
      </button>

      <div className="flex-1" />

      <button
        type="button"
        className="topaz-icon-btn max-md:h-11 max-md:w-11"
        aria-label="sign out"
        title="sign out"
        onClick={() => logoutMutation.mutate()}
        disabled={logoutMutation.isPending}
      >
        <LogOut size={16} aria-hidden="true" />
      </button>
    </nav>
  );
}
