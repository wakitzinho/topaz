export type FileKind = 'folder' | 'note' | 'attachment' | 'canvas';

export interface Vault {
  name: string;
}

export interface FileEntry {
  name: string;
  path: string;
  kind: FileKind;
}

export interface Note {
  path: string;
  title: string;
  content: string;
  hash: string;
  mtime: number;
}

export interface SessionResponse {
  authenticated: boolean;
}

export interface VaultsResponse {
  vaults: Vault[];
}

export interface FilesResponse {
  path: string;
  entries: FileEntry[];
}

export interface ConflictPayload {
  error?: string;
  current?: Note | null;
}

export interface FolderResponse {
  path: string;
}

export interface AttachmentResponse {
  path: string;
}

/** Raw `.canvas` file plus its content hash and mtime. */
export interface CanvasResponse {
  path: string;
  content: string;
  hash: string;
  mtime: number;
}

export interface CanvasConflictPayload {
  error?: string;
  current?: CanvasResponse | null;
}

export interface SearchHit {
  path: string;
  title: string;
  snippet: string;
  filenameMatch: boolean;
}

export interface SearchResponse {
  results: SearchHit[];
}
