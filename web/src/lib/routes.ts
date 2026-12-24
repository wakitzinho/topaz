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
  const stem = fileName.toLowerCase().endsWith('.md') ? fileName.slice(0, -3) : fileName;
  const suffix = attempt <= 1 ? '-copy' : `-copy-${attempt}`;
  const copyName = `${stem}${suffix}.md`;
  return dir ? `${dir}/${copyName}` : copyName;
}

export function untitledPath(index: number): string {
  return index <= 1 ? 'untitled.md' : `untitled-${index}.md`;
}
