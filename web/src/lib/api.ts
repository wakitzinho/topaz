import type { GraphData, GraphSettings } from './graph';
import type { ImportFile } from './folderImport';
import { normalizeSettings } from './settings';
import type { CustomFont, DeleteMode, VaultSettings } from './settings';
export type { CustomFont, DeleteMode, VaultSettings } from './settings';
import type {
  AttachmentResponse,
  CanvasResponse,
  ConflictPayload,
  FilesResponse,
  FolderResponse,
  Note,
  SearchResponse,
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

export function deleteNote(
  vault: string,
  path: string,
  mode: DeleteMode = 'permanent',
): Promise<void> {
  const params = new URLSearchParams({ path, mode });
  return request<void>(`/api/vaults/${encodeURIComponent(vault)}/notes?${params.toString()}`, {
    method: 'DELETE',
  });
}

export function deleteAttachment(
  vault: string,
  path: string,
  mode: DeleteMode = 'permanent',
): Promise<void> {
  const params = new URLSearchParams({ path, mode });
  return request<void>(`/api/vaults/${encodeURIComponent(vault)}/attachments?${params.toString()}`, {
    method: 'DELETE',
  });
}

export async function getSettings(vault: string): Promise<VaultSettings> {
  const settings = await request<unknown>(
    `/api/vaults/${encodeURIComponent(vault)}/settings`,
  );
  return normalizeSettings(settings);
}

export async function putSettings(
  vault: string,
  settings: VaultSettings,
): Promise<VaultSettings> {
  const saved = await request<unknown>(
    `/api/vaults/${encodeURIComponent(vault)}/settings`,
    { method: 'PUT', body: settings },
  );
  return normalizeSettings(saved);
}

export function uploadFont(vault: string, file: File): Promise<CustomFont> {
  const form = new FormData();
  form.append('file', file, file.name);
  return request<CustomFont>(`/api/vaults/${encodeURIComponent(vault)}/settings/fonts`, {
    method: 'POST',
    form,
  });
}

export async function deleteFont(vault: string, file: string): Promise<VaultSettings> {
  const settings = await request<unknown>(
    `/api/vaults/${encodeURIComponent(vault)}/settings/fonts/${encodeURIComponent(file)}`,
    { method: 'DELETE' },
  );
  return normalizeSettings(settings);
}

export function createFolder(vault: string, path: string): Promise<FolderResponse> {
  return request<FolderResponse>(`/api/vaults/${encodeURIComponent(vault)}/folders`, {
    method: 'POST',
    body: { path },
  });
}

export function renameFolder(
  vault: string,
  payload: { path: string; targetPath: string; updateLinks?: boolean },
): Promise<FolderResponse> {
  return request<FolderResponse>(
    `/api/vaults/${encodeURIComponent(vault)}/folders/rename`,
    { method: 'POST', body: payload },
  );
}

export function moveNote(
  vault: string,
  payload: { path: string; targetPath: string; content?: string; updateLinks?: boolean },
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

export function uploadAttachment(
  vault: string,
  path: string,
  file: File,
): Promise<AttachmentResponse> {
  const form = new FormData();
  form.append('path', path);
  form.append('file', file, file.name);
  return request<AttachmentResponse>(`/api/vaults/${encodeURIComponent(vault)}/attachments`, {
    method: 'POST',
    form,
  });
}

function canvasQuery(vault: string, path: string): string {
  return `/api/vaults/${encodeURIComponent(vault)}/canvases?${new URLSearchParams({ path }).toString()}`;
}

export function getCanvas(vault: string, path: string): Promise<CanvasResponse> {
  return request<CanvasResponse>(canvasQuery(vault, path));
}

/** Create an empty canvas. `path` is a folder (empty = vault root) or an exact `.canvas` path. */
export function createCanvas(vault: string, path = ''): Promise<CanvasResponse> {
  return request<CanvasResponse>(`/api/vaults/${encodeURIComponent(vault)}/canvases`, {
    method: 'POST',
    body: { path },
  });
}

export function putCanvas(
  vault: string,
  payload: { path: string; content: string; baseHash: string | null },
): Promise<CanvasResponse> {
  return request<CanvasResponse>(`/api/vaults/${encodeURIComponent(vault)}/canvases`, {
    method: 'PUT',
    body: payload,
  });
}

export function searchVault(
  vault: string,
  q: string,
  limit = 50,
): Promise<SearchResponse> {
  const params = new URLSearchParams({ q, limit: String(limit) });
  return request<SearchResponse>(
    `/api/vaults/${encodeURIComponent(vault)}/search?${params.toString()}`,
  );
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

/** Canvas-shaped conflict payloads share the notes 409 contract. */
export function canvasConflictFromError(
  error: unknown,
): { current: CanvasResponse | null } | null {
  const payload = conflictFromError(error);
  if (!payload) return null;
  const current = payload.current as CanvasResponse | null | undefined;
  return { current: current ?? null };
}

export function fileOperationErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.status === 409) return 'a file or folder with that name already exists';
    return error.message || fallback;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
