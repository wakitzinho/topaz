import type { FileEntry } from './types';

function encodePathSegments(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function vaultRoute(vault: string): string {
  return `/v/${encodeURIComponent(vault)}`;
}

export function noteRoute(vault: string, path: string): string {
  return `/v/${encodeURIComponent(vault)}/n/${encodePathSegments(path)}`;
}

export function graphRoute(vault: string): string {
  return `/v/${encodeURIComponent(vault)}/graph`;
}

export function canvasRoute(vault: string, path: string): string {
  return `/v/${encodeURIComponent(vault)}/canvas/${encodePathSegments(path)}`;
}

export interface ParsedCanvasPath {
  vault: string;
  canvasPath: string;
}

/** Parse `/v/:vault/canvas/:path` from a raw location pathname. */
export function parseCanvasPath(pathname: string): ParsedCanvasPath | null {
  const match = /^\/v\/([^/]+)\/canvas\/(.+)$/.exec(pathname);
  if (!match) return null;
  try {
    const vault = decodeURIComponent(match[1]);
    const canvasPath = match[2]
      .split('/')
      .map((segment) => decodeURIComponent(segment))
      .join('/');
    if (!canvasPath || !isCanvasPath(canvasPath)) return null;
    return { vault, canvasPath };
  } catch {
    return null;
  }
}

export function parseGraphPath(pathname: string): { vault: string } | null {
  const match = /^\/v\/([^/]+)\/graph\/?$/.exec(pathname);
  if (!match) return null;
  try {
    return { vault: decodeURIComponent(match[1]) };
  } catch {
    return null;
  }
}

/** Sentinel tab key for the global graph; real paths never contain NUL. */
export const GRAPH_TAB = '\u0000graph';

export interface ParsedWorkspacePath {
  vault: string;
  notePath: string | null;
}

/**
 * Parse `/v/:vault` and `/v/:vault/n/:path` from a raw location pathname.
 * We read the raw pathname so encoded slashes/hashes inside note paths survive.
 */
export function parseWorkspacePath(pathname: string): ParsedWorkspacePath | null {
  const match = /^\/v\/([^/]+)(?:\/(.*))?$/.exec(pathname);
  if (!match) {
    return null;
  }
  let vault: string;
  try {
    vault = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  const rest = match[2] ?? '';
  if (rest === '') {
    return { vault, notePath: null };
  }
  if (!rest.startsWith('n/')) {
    return null;
  }
  const rawNote = rest.slice(2);
  if (!rawNote) {
    return null;
  }
  try {
    const notePath = rawNote
      .split('/')
      .map((segment) => decodeURIComponent(segment))
      .join('/');
    return { vault, notePath };
  } catch {
    return null;
  }
}

export function displayEntryName(entry: Pick<FileEntry, 'kind' | 'name'>): string {
  if (entry.kind === 'note' && entry.name.toLowerCase().endsWith('.md')) {
    return entry.name.slice(0, -3);
  }
  return entry.name;
}

export function joinVaultPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

export function copyPathFor(path: string, attempt: number): string {
  const slash = path.lastIndexOf('/');
  const dir = slash >= 0 ? path.slice(0, slash) : '';
  const fileName = slash >= 0 ? path.slice(slash + 1) : path;
  const isCanvas = fileName.toLowerCase().endsWith('.canvas');
  const extension = isCanvas ? '.canvas' : '.md';
  const stem = isCanvas
    ? fileName.slice(0, -7)
    : fileName.toLowerCase().endsWith('.md')
      ? fileName.slice(0, -3)
      : fileName;
  const suffix = attempt <= 1 ? '-copy' : `-copy-${attempt}`;
  const copyName = `${stem}${suffix}${extension}`;
  return dir ? `${dir}/${copyName}` : copyName;
}

export function untitledPath(index: number): string {
  return index <= 1 ? 'untitled.md' : `untitled-${index}.md`;
}

export function untitledFolderName(index: number): string {
  return index <= 1 ? 'untitled' : `untitled-${index}`;
}

export function parentDir(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.slice(0, slash) : '';
}

export function fileName(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.slice(slash + 1) : path;
}

export function replaceFileName(path: string, name: string): string {
  return joinVaultPath(parentDir(path), name);
}

export function noteTitleFromPath(path: string): string {
  const name = fileName(path);
  return name.toLowerCase().endsWith('.md') ? name.slice(0, -3) : name;
}

export function isCanvasPath(path: string): boolean {
  return path.toLowerCase().endsWith('.canvas');
}

/** Display title for a canvas tab/tree entry: the filename stem. */
export function canvasTitleFromPath(path: string): string {
  const name = fileName(path);
  return isCanvasPath(name) ? name.slice(0, -7) : name;
}

export function markdownName(name: string): string {
  return name.toLowerCase().endsWith('.md') ? name : `${name}.md`;
}

export function canvasName(name: string): string {
  return name.toLowerCase().endsWith('.canvas') ? name : `${name}.canvas`;
}

const INVALID_ENTRY_CHARS = /[<>:"|?*]/;

export function validateEntryName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'name is required';
  if (trimmed === '.' || trimmed === '..') return 'that name is not allowed';
  if (trimmed.startsWith('.')) return 'names cannot start with a dot';
  if (trimmed.endsWith('.')) return 'names cannot end with a dot';
  if (trimmed.includes('/')) return 'use the move action to change folders';
  if (
    INVALID_ENTRY_CHARS.test(trimmed) ||
    Array.from(trimmed).some((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127;
    })
  ) {
    return 'name contains characters that are not allowed';
  }
  if (trimmed.length > 120) return 'name is too long';
  return null;
}

export function validateFolderPathInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return 'folder name is required';
  if (trimmed.startsWith('/') || trimmed.endsWith('/')) return 'folder path cannot start or end with /';
  const segments = trimmed.split('/');
  for (const segment of segments) {
    if (!segment.trim()) return 'folder path cannot contain empty folders';
    if (segment !== segment.trim()) return 'folder names cannot start or end with spaces';
    const error = validateEntryName(segment);
    if (error) return error;
  }
  return null;
}
