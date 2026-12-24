import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { getSession } from '../lib/api';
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

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginRoute />} />
        <Route
          path="/"
          element={
            <AuthGate>
              <HomePage />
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
