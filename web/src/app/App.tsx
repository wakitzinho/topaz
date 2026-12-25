import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { createNote, getSession, getSettings, listVaults } from '../lib/api';
import { ApiError } from '../lib/api';
import { noteRoute, noteTitleFromPath, untitledPath, vaultRoute } from '../lib/routes';
import { applySettingsToDocument, getLastOpen } from '../lib/settings';
import { EmptyState } from '../components/EmptyState';
import { GemMark } from '../components/GemMark';
import { HomePage } from '../components/HomePage';
import { LoginPage } from '../components/LoginPage';
import { WorkspaceRoute } from '../components/Workspace';

function FullScreenLoading() {
  return (
    <div
      role="status"
      className="flex h-full items-center justify-center gap-2 bg-app text-[12px] text-muted"
    >
      <GemMark size={20} />
      opening topaz…
    </div>
  );
}

function AuthGate({ children }: { children: ReactNode }) {
  const location = useLocation();
  const session = useQuery({
    queryKey: ['session'],
    queryFn: getSession,
    retry: false,
    staleTime: 30_000,
  });

  if (session.isPending) {
    return <FullScreenLoading />;
  }

  if (session.isError) {
    return (
      <div className="flex h-full items-center justify-center bg-app">
        <EmptyState
          title="couldn't reach topaz"
          description="check that the server is running, then try again."
          action={
            <button
              type="button"
              className="topaz-btn topaz-btn-primary"
              onClick={() => session.refetch()}
            >
              retry
            </button>
          }
        />
      </div>
    );
  }

  if (!session.data.authenticated) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }

  return <>{children}</>;
}

function LoginRoute() {
  const session = useQuery({
    queryKey: ['session'],
    queryFn: getSession,
    retry: false,
    staleTime: 30_000,
  });

  if (session.data?.authenticated) {
    return <Navigate to="/" replace />;
  }

  return <LoginPage />;
}

let startupCreateStarted = false;

/**
 * Root route: honour the last vault's files/startup setting. "vault picker"
 * (default) and any failure land on HomePage; in-app "all vaults" navigation
 * passes showPicker state so it is never bounced back.
 */
function StartupGate() {
  const location = useLocation();
  const navigate = useNavigate();
  const showPicker = Boolean(
    (location.state as { showPicker?: unknown } | null)?.showPicker,
  );
  const lastOpen = useMemo(() => getLastOpen(), []);
  const [createFailed, setCreateFailed] = useState(false);

  const vaultsQuery = useQuery({
    queryKey: ['vaults'],
    queryFn: listVaults,
    retry: false,
    enabled: !showPicker && Boolean(lastOpen),
  });
  const vaultKnown = Boolean(
    lastOpen && vaultsQuery.data?.vaults.some((v) => v.name === lastOpen.vault),
  );
  const settingsQuery = useQuery({
    queryKey: lastOpen ? ['settings', lastOpen.vault] : ['settings', null],
    queryFn: () => getSettings(lastOpen?.vault ?? ''),
    retry: false,
    enabled: !showPicker && vaultKnown,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (settingsQuery.data && lastOpen) {
      applySettingsToDocument(settingsQuery.data, lastOpen.vault);
    }
  }, [lastOpen, settingsQuery.data]);

  const startup = settingsQuery.data?.files.startup;
  const creating = useRef(false);

  useEffect(() => {
    if (showPicker || createFailed || !lastOpen || startup !== 'new-note') return;
    if (startupCreateStarted || creating.current) return;
    creating.current = true;
    startupCreateStarted = true;
    const inlineTitle = settingsQuery.data?.editor.inlineTitle ?? true;
    void (async () => {
      for (let index = 1; index <= 20; index += 1) {
        const path = untitledPath(index);
        try {
          const note = await createNote(lastOpen.vault, {
            path,
            content: inlineTitle ? `# ${noteTitleFromPath(path)}\n` : '',
          });
          navigate(noteRoute(lastOpen.vault, note.path), { replace: true });
          return;
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) continue;
          setCreateFailed(true);
          return;
        }
      }
      setCreateFailed(true);
    })();
  }, [createFailed, lastOpen, navigate, settingsQuery.data?.editor.inlineTitle, showPicker, startup]);

  if (showPicker || createFailed) return <HomePage />;
  if (!lastOpen) return <HomePage />;
  if (vaultsQuery.isPending || (vaultKnown && settingsQuery.isPending)) {
    return <FullScreenLoading />;
  }
  if (!vaultKnown || settingsQuery.isError) return <HomePage />;
  if (startup === 'last-opened') {
    return (
      <Navigate
        to={lastOpen.path ? noteRoute(lastOpen.vault, lastOpen.path) : vaultRoute(lastOpen.vault)}
        replace
      />
    );
  }
  if (startup === 'new-note') return <FullScreenLoading />;
  return <HomePage />;
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginRoute />} />
        <Route
          path="/"
          element={
            <AuthGate>
              <StartupGate />
            </AuthGate>
          }
        />
        <Route
          path="/v/:vaultId/*"
          element={
            <AuthGate>
              <WorkspaceRoute />
            </AuthGate>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
