import type { GraphData, GraphSettings } from './graph';
import type { ImportFile } from './folderImport';
import type {
  ConflictPayload,
  FilesResponse,
  FolderResponse,
  Note,
  SessionResponse,
  Vault,
  VaultsResponse,
} from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly payload: unknown;

  constructor(status: number, payload: unknown) {
    super(extractMessage(payload) ?? `request failed with status ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

function extractMessage(payload: unknown): string | null {
  if (payload && typeof payload === 'object' && 'error' in payload) {
    const value = (payload as { error?: unknown }).error;
    return typeof value === 'string' ? value : null;
  }
  return null;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  form?: FormData;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET') {
    headers['X-Topaz-Request'] = '1';
  }
  let body: BodyInit | undefined;
  if (options.form) {
    body = options.form;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const response = await fetch(path, {
    method,
    headers,
    body,
    credentials: 'same-origin',
  });

  const text = await response.text();
  let payload: unknown = null;
  if (text.length > 0) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    throw new ApiError(response.status, payload);
  }
  return payload as T;
}

function noteQuery(vault: string, path: string): string {
  return `/api/vaults/${encodeURIComponent(vault)}/notes?${new URLSearchParams({ path }).toString()}`;
}

export function getSession(): Promise<SessionResponse> {
  return request<SessionResponse>('/api/auth/session');
}

export function login(password: string): Promise<SessionResponse> {
  return request<SessionResponse>('/api/auth/login', {
    method: 'POST',
    body: { password },
  });
}

export function logout(): Promise<SessionResponse> {
  return request<SessionResponse>('/api/auth/logout', { method: 'POST' });
}

export async function listVaults(): Promise<VaultsResponse> {
  return request<VaultsResponse>('/api/vaults');
}

export function createVault(name: string): Promise<Vault> {
  return request<Vault>('/api/vaults', { method: 'POST', body: { name } });
}

export function importVault(name: string, files: ImportFile[]): Promise<Vault> {
  const form = new FormData();
  form.append('name', name);
  for (const item of files) {
    form.append('path', item.path);
    form.append('file', item.file, item.file.name);
  }
  return request<Vault>('/api/vaults/import', { method: 'POST', form });
}

export function listFiles(vault: string, path = ''): Promise<FilesResponse> {
  const query = path ? `?${new URLSearchParams({ path }).toString()}` : '';
  return request<FilesResponse>(`/api/vaults/${encodeURIComponent(vault)}/files${query}`);
}

export function getNote(vault: string, path: string): Promise<Note> {
  return request<Note>(noteQuery(vault, path));
}

export function putNote(
  vault: string,
  payload: { path: string; content: string; baseHash: string | null },
): Promise<Note> {
  return request<Note>(`/api/vaults/${encodeURIComponent(vault)}/notes`, {
    method: 'PUT',
    body: payload,
  });
}

export function createNote(
  vault: string,
  payload: { path: string; content?: string },
): Promise<Note> {
  return request<Note>(`/api/vaults/${encodeURIComponent(vault)}/notes`, {
    method: 'POST',
    body: payload,
  });
}

export function deleteNote(vault: string, path: string): Promise<void> {
  return request<void>(noteQuery(vault, path), { method: 'DELETE' });
}

export function createFolder(vault: string, path: string): Promise<FolderResponse> {
  return request<FolderResponse>(`/api/vaults/${encodeURIComponent(vault)}/folders`, {
    method: 'POST',
    body: { path },
  });
}

export function moveNote(
  vault: string,
  payload: { path: string; targetPath: string; content?: string },
): Promise<Note> {
  return request<Note>(`/api/vaults/${encodeURIComponent(vault)}/notes/move`, {
    method: 'POST',
    body: payload,
  });
}

export function copyNote(
  vault: string,
  payload: { path: string; targetPath: string },
): Promise<Note> {
  return request<Note>(`/api/vaults/${encodeURIComponent(vault)}/notes/copy`, {
    method: 'POST',
    body: payload,
  });
}

export function getGraph(vault: string): Promise<GraphData> {
  return request<GraphData>(`/api/vaults/${encodeURIComponent(vault)}/graph`);
}

export function getGraphSettings(vault: string): Promise<GraphSettings> {
  return request<GraphSettings>(
    `/api/vaults/${encodeURIComponent(vault)}/graph/settings`,
  );
}

export function putGraphSettings(
  vault: string,
  settings: GraphSettings,
): Promise<GraphSettings> {
  return request<GraphSettings>(
    `/api/vaults/${encodeURIComponent(vault)}/graph/settings`,
    { method: 'PUT', body: settings },
  );
}

export function conflictFromError(error: unknown): ConflictPayload | null {
  if (error instanceof ApiError && error.status === 409) {
    const payload = error.payload;
    if (payload && typeof payload === 'object') {
      return payload as ConflictPayload;
    }
    return {};
  }
  return null;
}

export function fileOperationErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.status === 409) return 'a file or folder with that name already exists';
    return error.message || fallback;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
