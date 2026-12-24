import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { GemMark } from './GemMark';
import { ApiError, login } from '../lib/api';
import type { SessionResponse } from '../lib/types';

function loginErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) {
    return 'too many attempts, try again shortly';
  }
  return "couldn't sign in";
}

export function LoginPage() {
  const [password, setPassword] = useState('');
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  const mutation = useMutation({
    mutationFn: (value: string) => login(value),
    onSuccess: (session) => {
      queryClient.setQueryData<SessionResponse>(['session'], session);
      navigate(from, { replace: true });
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password || mutation.isPending) return;
    mutation.mutate(password);
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-app px-4 py-10">
      <main className="w-full max-w-[360px]">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <span className="text-accent">
            <GemMark size={34} />
          </span>
          <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.01em]">
            topaz
          </h1>
          <p className="text-secondary">your private markdown brain</p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="topaz-card p-5"
          aria-label="sign in"
        >
          <label className="block" htmlFor="password">
            <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
              password
            </span>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              autoFocus
              className="topaz-input"
              placeholder="enter vault password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={mutation.isPending}
              aria-invalid={mutation.isError}
              aria-describedby={mutation.isError ? 'login-error' : undefined}
            />
          </label>

          {mutation.isError ? (
            <p
              id="login-error"
              role="alert"
              className="mt-3 text-[12px] text-danger"
            >
              {loginErrorMessage(mutation.error)}
            </p>
          ) : (
            <p className="mt-3 text-[12px] text-muted">
              one password for this instance
            </p>
          )}

          <button
            type="submit"
            className="topaz-btn topaz-btn-primary mt-4 w-full"
            disabled={!password || mutation.isPending}
          >
            {mutation.isPending ? 'signing in…' : 'sign in'}
          </button>
        </form>

        <p className="mt-6 text-center text-[11px] text-muted">
          private by default. host it yourself.
        </p>
      </main>
    </div>
  );
}
