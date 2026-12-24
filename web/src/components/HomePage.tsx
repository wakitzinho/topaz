import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { GemMark } from './GemMark';
import { Modal } from './Modal';
import { EmptyState } from './EmptyState';
import { VaultLauncher } from './VaultLauncher';
import { CreateVaultDialog, OpenFolderDialog } from './VaultDialogs';
import { listVaults, logout } from '../lib/api';
import { vaultRoute } from '../lib/routes';
import type { SessionResponse } from '../lib/types';

type DialogKind = 'create' | 'open' | null;

export function HomePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [launcherDismissed, setLauncherDismissed] = useState(false);

  const vaultsQuery = useQuery({
    queryKey: ['vaults'],
    queryFn: listVaults,
    retry: false,
  });

  const logoutMutation = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.setQueryData<SessionResponse>(['session'], { authenticated: false });
      queryClient.clear();
      navigate('/login', { replace: true });
    },
  });

  const vaults = vaultsQuery.data?.vaults ?? [];
  const noVaults = vaultsQuery.isSuccess && vaults.length === 0;
  const showLauncherModal = noVaults && !launcherDismissed && dialog === null;
  const closeLauncher = () => setLauncherDismissed(true);

  const launcher = (
    <VaultLauncher
      vaults={vaults}
      onOpenVault={(name) => navigate(vaultRoute(name))}
      onCreateVault={() => setDialog('create')}
      onOpenFolder={() => setDialog('open')}
      onClose={showLauncherModal ? closeLauncher : undefined}
    />
  );

  return (
    <div className="relative flex min-h-full flex-col bg-app">
      <header className="flex h-[52px] flex-none items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span className="text-accent">
            <GemMark size={20} />
          </span>
          <span className="text-[14px] font-semibold tracking-[-0.01em]">topaz</span>
        </div>
        <button
          type="button"
          className="topaz-btn topaz-btn-ghost"
          onClick={() => logoutMutation.mutate()}
          disabled={logoutMutation.isPending}
        >
          <LogOut size={15} aria-hidden="true" />
          sign out
        </button>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-10 pt-2">
        {vaultsQuery.isPending ? (
          <p role="status" className="text-[12px] text-muted">
            loading vaults…
          </p>
        ) : vaultsQuery.isError ? (
          <div className="topaz-dialog-panel text-center">
            <EmptyState
              title="couldn't load vaults"
              description="check the server connection and try again."
              action={
                <button
                  type="button"
                  className="topaz-btn topaz-btn-ghost"
                  onClick={() => vaultsQuery.refetch()}
                >
                  retry
                </button>
              }
            />
          </div>
        ) : showLauncherModal ? null : (
          launcher
        )}
      </main>

      {showLauncherModal ? (
        <Modal onClose={closeLauncher} labelledBy="vault-launcher-title">
          {launcher}
        </Modal>
      ) : null}

      {dialog === 'create' ? (
        <CreateVaultDialog
          onClose={() => setDialog(null)}
          onCreated={(name) => navigate(vaultRoute(name))}
        />
      ) : null}

      {dialog === 'open' ? (
        <OpenFolderDialog
          onClose={() => setDialog(null)}
          onCreated={(name) => navigate(vaultRoute(name))}
        />
      ) : null}
    </div>
  );
}
