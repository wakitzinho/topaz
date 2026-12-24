import { X } from 'lucide-react';
import { GemMark } from './GemMark';
import type { Vault } from '../lib/types';

interface VaultLauncherProps {
  vaults: Vault[];
  onOpenVault: (name: string) => void;
  onCreateVault: () => void;
  onOpenFolder: () => void;
  onClose?: () => void;
}

export function VaultLauncher({
  vaults,
  onOpenVault,
  onCreateVault,
  onOpenFolder,
  onClose,
}: VaultLauncherProps) {
  return (
    <section className="topaz-launcher-panel" aria-labelledby="vault-launcher-title">
      {onClose ? (
        <button
          type="button"
          className="topaz-icon-btn absolute right-3 top-3"
          aria-label="close vault manager"
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      ) : null}

      <div className="flex flex-col items-center text-center">
        <div className="flex h-[76px] items-center justify-center text-accent" aria-hidden="true">
          <GemMark size={64} />
        </div>
        <h1
          id="vault-launcher-title"
          className="mt-1 text-[28px] font-semibold leading-tight tracking-[-0.02em] text-primary"
        >
          Topaz
        </h1>
        <p className="mt-1 text-[12px] text-secondary">Version 0.1.0</p>
      </div>

      <div className="mt-7 overflow-hidden rounded-[8px] border border-hairline bg-elevated">
        {vaults.length > 0 ? (
          <div className="topaz-scroll max-h-[220px] overflow-y-auto">
            {vaults.map((vault, index) => (
              <button
                key={vault.name}
                type="button"
                onClick={() => onOpenVault(vault.name)}
                className={`group flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors duration-100 hover:bg-hover ${
                  index > 0 ? 'border-t border-hairline' : ''
                }`}
              >
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-medium text-primary">
                    {vault.name}
                  </span>
                  <span className="mt-0.5 block text-[12px] text-secondary">open vault</span>
                </span>
                <span className="flex h-8 min-w-[92px] flex-none items-center justify-center rounded-[6px] border border-line px-3 text-[13px] font-medium text-secondary transition-colors duration-100 group-hover:bg-hover group-hover:text-primary">
                  Open
                </span>
              </button>
            ))}
          </div>
        ) : null}

        <div
          className={`flex items-center justify-between gap-4 px-4 py-3.5 ${
            vaults.length > 0 ? 'border-t border-hairline' : ''
          }`}
        >
          <div className="min-w-0">
            <h2 className="text-[14px] font-medium text-primary">Create new vault</h2>
            <p className="mt-0.5 text-[12px] leading-relaxed text-secondary">
              Start empty or import an existing vault folder or .zip.
            </p>
          </div>
          <button
            type="button"
            className="topaz-btn topaz-btn-primary h-8 min-w-[92px] flex-none"
            onClick={onCreateVault}
            data-autofocus
          >
            Create
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-hairline px-4 py-3.5">
          <div className="min-w-0">
            <h2 className="text-[14px] font-medium text-primary">Open folder as vault</h2>
            <p className="mt-0.5 text-[12px] leading-relaxed text-secondary">
              Choose an existing folder of Markdown files.
            </p>
          </div>
          <button
            type="button"
            className="topaz-btn topaz-btn-ghost h-8 min-w-[92px] flex-none"
            onClick={onOpenFolder}
          >
            Open
          </button>
        </div>
      </div>

      <p className="mt-4 text-center text-[11px] text-muted">
        Vaults are folders stored on your Topaz server.
      </p>
    </section>
  );
}
